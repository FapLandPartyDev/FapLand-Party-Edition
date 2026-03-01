import {
  app,
  BrowserWindow,
  protocol,
  ipcMain,
  dialog,
  Menu,
  shell,
  nativeImage,
  session,
  type OpenDialogOptions,
} from "electron";
import path from "node:path";
import { createReadStream, existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { appendFile, readdir, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { createIPCHandler } from "trpc-electron/main";
import { config as loadDotenv } from "dotenv";
import { appRouter } from "./trpc/router";
import { installMcp } from "./mcp/integration";
import { multifunplayerBridge, startSavedBridge } from "./services/multifunplayer";
import { getNodeEnv } from "../src/zod/env";
import { isVideoExtension, SUPPORTED_VIDEO_EXTENSIONS } from "../src/constants/videoFormats";
import { approveDialogPath } from "./services/dialogPathApproval";
import { normalizeMultiplayerAuthCallback } from "./services/authCallback";
import { extractOpenedFileArguments } from "./services/openedFileArguments";
import { ensureAppDatabaseReady, resolveDatabaseUrl } from "./services/db";
import { initStore, getStore, safeStoreGet, safeStoreSet } from "./services/store";
import { scanInstallSources } from "./services/installer";
import {
  getPortableDataRoot,
  normalizeUserDataSuffix,
  resolvePortableLinkedPath,
} from "./services/portable";
import { resolveExistingLocalMediaPath } from "./services/localMedia";
import { initializePortableStorageDefaults } from "./services/storagePaths";
import { proxyExternalRequest } from "./services/integrations";
import { startContinuousPhashScan, stopContinuousPhashScan } from "./services/phashScanService";
import {
  startContinuousWebsiteVideoScan,
  stopContinuousWebsiteVideoScan,
} from "./services/webVideoScanService";
import { createMediaResponse } from "./services/protocol/mediaResponse";
import { cancelAllMediaHealthInspections } from "./services/mediaHealth";
import { initializeAppUpdater, subscribeToUpdateState } from "./services/updater";
import { subscribeToEroScriptsLoginStatus } from "./services/eroscripts";
import {
  getRendererPerformanceState,
  setRendererPerformanceState,
} from "./services/rendererPerformance";
import {
  applyGraphicsCompatibilityFlags,
  readGraphicsCompatibilitySettings,
} from "./services/graphicsCompatibility";
import { applyElectronGpuEnv } from "./services/ffmpegEnv";
import {
  getGpuDiagnosticsSnapshot,
  refreshGpuDiagnosticsSnapshot,
} from "./services/gpuDiagnostics";
import {
  startContinuousDatabaseBackup,
  stopContinuousDatabaseBackup,
} from "./services/databaseBackup";
import {
  startContinuousSettingsBackup,
  stopContinuousSettingsBackup,
} from "./services/settingsBackup";
import { debugLog, initializeDebugLogging } from "./services/debugLogging";
import {
  importDefaultAcquisitionSources,
  startAcquisitionService,
  stopAcquisitionService,
} from "./services/acquisition";
import {
  downloadMusicFromUrl,
  downloadPlaylistFromUrl,
  isSupportedMusicUrl,
} from "./services/musicDownload";
import { GRAPHICS_GPU_CRASH_HINT_PENDING_KEY } from "../src/constants/graphicsSettings";
import {
  ALWAYS_RECOVERY_MODE_KEY,
  normalizeAlwaysRecoveryMode,
} from "../src/constants/startupSettings";
import {
  backupDatabaseForRecovery,
  clearRecoveryCaches,
  getStartupRecoveryStatus,
  listDatabaseBackups,
  repairDatabaseForRecovery,
  restoreDatabaseBackup,
  resetInstallationForRecovery,
  resetSettingsForRecovery,
} from "./services/startupRecovery";
import {
  connectTCodeUdp,
  disconnectTCodeUdp,
  sendTCodeUdp,
} from "./services/tcodeUdp";

const OPENABLE_FILE_EXTENSIONS = new Set([".hero", ".round", ".fplay", ".fpack", ".torrent"]);
const pendingOpenedFiles: string[] = [];
const pendingAuthCallbacks: string[] = [];
let pendingGpuRecoveryHint = false;
let appOpenRendererReady = false;
let mainWindowRef: BrowserWindow | null = null;
let rendererDevToolsWindowRef: BrowserWindow | null = null;
let trpcIpcHandler: { attachWindow: (window: BrowserWindow) => void } | null = null;
let performanceSnapshotTimer: ReturnType<typeof setInterval> | null = null;
let normalStartupPromise: Promise<void> | null = null;
let mcpRuntime: ReturnType<typeof installMcp> | null = null;
let startupRecoveryActive = false;
let gpuCrashHandlerRegistered = false;
let selectedSerialPortMetadata: {
  portName: string;
  displayName: string | null;
  vendorId: string | null;
  productId: string | null;
} | null = null;
const WINDOW_ZOOM_STEP = 0.5;

function getWindowZoomPercent(win: BrowserWindow): number {
  return Math.round(win.webContents.getZoomFactor() * 100);
}

function notifyWindowZoomChanged(win: BrowserWindow): number {
  const zoomPercent = getWindowZoomPercent(win);
  win.webContents.send("window:zoom-changed", zoomPercent);
  return zoomPercent;
}

function setWindowZoomLevel(win: BrowserWindow, zoomLevel: number): number {
  win.webContents.setZoomLevel(zoomLevel);
  return notifyWindowZoomChanged(win);
}

function changeWindowZoomLevel(win: BrowserWindow, delta: number): number {
  return setWindowZoomLevel(win, win.webContents.getZoomLevel() + delta);
}

function reportFatalStartupError(error: unknown): void {
  const message =
    error instanceof Error ? `${error.message}\n\n${error.stack ?? ""}` : String(error);
  console.error("Fatal startup error", error);
  debugLog.error("main", "Fatal startup error", error);

  try {
    dialog.showErrorBox("Fap Land failed to start", message);
  } catch {
    // Best-effort reporting only.
  }
}

process.on("uncaughtException", (error) => {
  debugLog.error("process", "Uncaught exception", error);
  reportFatalStartupError(error);
});

process.on("unhandledRejection", (reason) => {
  debugLog.error("process", "Unhandled rejection", reason);
  reportFatalStartupError(reason);
});

// Allow custom app:// URLs to behave like normal web URLs, including
// media streaming and fetch() from the renderer.
loadDotenv();

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

const userDataSuffix = normalizeUserDataSuffix(process.env.FLAND_USER_DATA_SUFFIX);
const portableDataRoot = getPortableDataRoot(userDataSuffix);
if (portableDataRoot) {
  app.setPath("userData", portableDataRoot);
  app.setPath("sessionData", path.join(portableDataRoot, "session"));
} else if (userDataSuffix) {
  // Allow running multiple clients on one machine with isolated session/state storage.
  app.setPath("userData", path.join(app.getPath("appData"), `f-land-${userDataSuffix}`));
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.join(__dirname, "..");
const env = getNodeEnv();
const normalizedProcessEnv: NodeJS.ProcessEnv = {
  ...process.env,
  APP_ROOT,
};

if (env.databaseUrlRaw) {
  normalizedProcessEnv.DATABASE_URL = env.databaseUrlRaw;
} else {
  delete normalizedProcessEnv.DATABASE_URL;
}

if (env.viteDevServerUrl) {
  normalizedProcessEnv.VITE_DEV_SERVER_URL = env.viteDevServerUrl;
} else {
  delete normalizedProcessEnv.VITE_DEV_SERVER_URL;
}

if (env.updateRepository) {
  normalizedProcessEnv.FLAND_UPDATE_REPOSITORY = env.updateRepository;
} else {
  delete normalizedProcessEnv.FLAND_UPDATE_REPOSITORY;
}

process.env = normalizedProcessEnv;

const VITE_DEV_SERVER_URL = process.env.VITE_DEV_SERVER_URL;
const RENDERER_DIST = path.join(APP_ROOT, "dist");
const isDevServerEnabled = Boolean(VITE_DEV_SERVER_URL);
const isDevelopmentToolsEnabled = isDevServerEnabled || env.enableDevFeatures;
const remoteDebuggingPort = env.remoteDebuggingPort ?? (isDevelopmentToolsEnabled ? 9222 : null);
const PACKAGED_RENDERER_ENTRY_URL = "app://renderer/index.html";
const REACT_DEVTOOLS_EXTENSION_ID = "fmkadmapgofadopljbjfkapdkoienihi";

function getRendererRouteFromWindow(win: BrowserWindow | null): string {
  if (!win || win.isDestroyed()) return "unknown";
  const url = win.webContents.getURL();
  const hashPath = url.match(/#([^?]*)/)?.[1];
  if (hashPath) return hashPath.startsWith("/") ? hashPath : `/${hashPath}`;
  try {
    return new URL(url).pathname || "unknown";
  } catch {
    return "unknown";
  }
}

function isGameRendererRoute(route: string): boolean {
  return route === "/game" || route === "/multiplayer-match";
}

type DevToolsTarget = {
  type?: string;
  title?: string;
  url?: string;
  devtoolsFrontendUrl?: string;
  devtoolsFrontendUrlCompat?: string;
  webSocketDebuggerUrl?: string;
};

if (remoteDebuggingPort !== null) {
  app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
  app.commandLine.appendSwitch("remote-debugging-port", String(remoteDebuggingPort));
}

// GPU rendering flags — GPU-agnostic by default, but configurable because some
// NVIDIA/Chromium driver paths can fail in the compositor or video surface.
// Note: VA-API hardware video decode (AcceleratedVideoDecodeLinuxGL) is Intel/AMD-only on
// Linux; applyGraphicsCompatibilityFlags turns it on only when no NVIDIA GPU is present.
// For Nvidia on Linux, hardware video decode inside Chromium is not supported.
// The decode throughput improvement comes from the FFmpeg NVDEC path in mediaResponse.ts.
const graphicsCompatibilityFlags = applyGraphicsCompatibilityFlags();

// Register before app.ready so diagnostics can wait for the one event after
// which Electron documents GPU information as usable. Keep this one-shot:
// querying GPU details from a recurring gpu-info-update handler can create an
// expensive feedback loop on Windows display drivers.
const initialGpuInfoReady = new Promise<void>((resolve) => {
  app.once("gpu-info-update", () => resolve());
});

// Apply DRI_PRIME to the process environment so Electron's Chromium GPU
// sub-process inherits the same GPU selection as FFmpeg.
applyElectronGpuEnv();

function getReactDevToolsUserDataRoots(): string[] {
  const home = app.getPath("home");
  const localAppData = process.env.LOCALAPPDATA;

  switch (process.platform) {
    case "darwin":
      return [
        path.join(home, "Library/Application Support/Google/Chrome"),
        path.join(home, "Library/Application Support/Google/Chrome Beta"),
        path.join(home, "Library/Application Support/Chromium"),
        path.join(home, "Library/Application Support/BraveSoftware/Brave-Browser"),
        path.join(home, "Library/Application Support/Microsoft Edge"),
      ];
    case "win32":
      if (!localAppData) return [];
      return [
        path.join(localAppData, "Google/Chrome/User Data"),
        path.join(localAppData, "Google/Chrome Beta/User Data"),
        path.join(localAppData, "Chromium/User Data"),
        path.join(localAppData, "BraveSoftware/Brave-Browser/User Data"),
        path.join(localAppData, "Microsoft/Edge/User Data"),
      ];
    default:
      return [
        path.join(home, ".config/google-chrome"),
        path.join(home, ".config/google-chrome-beta"),
        path.join(home, ".config/chromium"),
        path.join(home, ".config/BraveSoftware/Brave-Browser"),
        path.join(home, ".config/microsoft-edge"),
      ];
  }
}

async function findReactDevToolsExtensionPath(): Promise<string | null> {
  const versionCollator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

  for (const userDataRoot of getReactDevToolsUserDataRoots()) {
    let profileNames: string[];
    try {
      const entries = await readdir(userDataRoot, { withFileTypes: true });
      profileNames = entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .filter((name) => name === "Default" || name.startsWith("Profile "));
    } catch {
      continue;
    }

    for (const profileName of profileNames.sort((left, right) => {
      if (left === "Default") return -1;
      if (right === "Default") return 1;
      return versionCollator.compare(left, right);
    })) {
      const extensionRoot = path.join(
        userDataRoot,
        profileName,
        "Extensions",
        REACT_DEVTOOLS_EXTENSION_ID
      );

      let versionNames: string[];
      try {
        const versionEntries = await readdir(extensionRoot, { withFileTypes: true });
        versionNames = versionEntries
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .sort((left, right) => versionCollator.compare(right, left));
      } catch {
        continue;
      }

      for (const versionName of versionNames) {
        const manifestPath = path.join(extensionRoot, versionName, "manifest.json");
        try {
          const manifestStat = await stat(manifestPath);
          if (manifestStat.isFile()) {
            return path.join(extensionRoot, versionName);
          }
        } catch {
          // Keep looking through other installed copies.
        }
      }
    }
  }

  return null;
}

async function installReactDevTools(): Promise<void> {
  if (!isDevelopmentToolsEnabled) return;

  const existingExtension = session.defaultSession.getExtension(REACT_DEVTOOLS_EXTENSION_ID);
  if (existingExtension) return;

  const extensionPath = await findReactDevToolsExtensionPath();
  if (!extensionPath) {
    console.warn(
      "React DevTools extension was not found in a local Chrome/Chromium profile. Install it in your browser to enable the React Profiler tab inside Electron DevTools."
    );
    return;
  }

  try {
    await session.defaultSession.loadExtension(extensionPath);
    console.log(`Loaded React DevTools from ${extensionPath}`);
  } catch (error) {
    console.warn("Failed to load React DevTools extension", error);
  }
}

async function logRemoteInspectorUrl(mainWindow: BrowserWindow): Promise<void> {
  if (remoteDebuggingPort === null) return;

  try {
    const response = await fetch(`http://127.0.0.1:${remoteDebuggingPort}/json/list`);
    if (!response.ok) return;

    const targets = (await response.json()) as DevToolsTarget[];
    const currentUrl = mainWindow.webContents.getURL();
    const target =
      targets.find((entry) => entry.type === "page" && entry.url === currentUrl) ??
      targets.find((entry) => entry.type === "page" && entry.title === mainWindow.getTitle()) ??
      targets.find((entry) => entry.type === "page");

    const frontendPath = target?.devtoolsFrontendUrlCompat ?? target?.devtoolsFrontendUrl;
    const wsUrl = target?.webSocketDebuggerUrl;
    const wsPath = wsUrl?.replace(/^ws:\/\/127\.0\.0\.1:\d+/, "127.0.0.1:" + remoteDebuggingPort);

    if (wsPath) {
      console.log(
        `Open this in Chrome for the renderer inspector: devtools://devtools/bundled/inspector.html?ws=${wsPath}`
      );
    }

    if (frontendPath) {
      const inspectorUrl =
        frontendPath.startsWith("http://") || frontendPath.startsWith("https://")
          ? frontendPath
          : `http://127.0.0.1:${remoteDebuggingPort}${frontendPath}`;

      console.log(`Fallback remote inspector URL: ${inspectorUrl}`);
    }
  } catch (error) {
    console.warn("Failed to resolve remote Chrome DevTools frontend URL", error);
  }
}

function showRendererDevTools(mainWindow: BrowserWindow): void {
  if (!isDevelopmentToolsEnabled) return;
  if (mainWindow.isDestroyed()) return;

  let devToolsWindow = rendererDevToolsWindowRef;
  if (!devToolsWindow || devToolsWindow.isDestroyed()) {
    devToolsWindow = new BrowserWindow({
      width: 1280,
      height: 900,
      title: "F-Land DevTools",
      autoHideMenuBar: true,
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        devTools: false,
      },
    });
    rendererDevToolsWindowRef = devToolsWindow;

    devToolsWindow.on("closed", () => {
      if (rendererDevToolsWindowRef === devToolsWindow) {
        rendererDevToolsWindowRef = null;
      }

      if (!mainWindow.isDestroyed() && mainWindow.webContents.isDevToolsOpened()) {
        mainWindow.webContents.closeDevTools();
      }
    });
  }

  mainWindow.webContents.setDevToolsWebContents(devToolsWindow.webContents);
  mainWindow.webContents.once("devtools-opened", () => {
    if (!devToolsWindow?.isDestroyed()) {
      devToolsWindow.show();
      devToolsWindow.focus();
    }
  });

  mainWindow.webContents.openDevTools({
    mode: "detach",
    activate: true,
  });

  setTimeout(() => {
    if (mainWindow.isDestroyed()) return;
    console.log(`Renderer DevTools opened: ${mainWindow.webContents.isDevToolsOpened()}`);
  }, 250);
}

function scheduleRendererDevTools(mainWindow: BrowserWindow): void {
  if (!isDevelopmentToolsEnabled) return;

  let opened = false;
  const openOnce = () => {
    if (opened || mainWindow.isDestroyed()) return;
    opened = true;
    showRendererDevTools(mainWindow);
  };

  mainWindow.once("ready-to-show", () => {
    setTimeout(openOnce, 150);
  });

  mainWindow.webContents.once("did-finish-load", () => {
    setTimeout(openOnce, 150);
  });
}

async function normalizeOpenedFilePath(rawPath: string): Promise<string | null> {
  const trimmed = rawPath.trim();
  if (trimmed.length === 0 || trimmed.startsWith("-")) return null;

  const normalized = path.normalize(path.resolve(trimmed));
  let pathStat: Awaited<ReturnType<typeof stat>>;
  try {
    pathStat = await stat(normalized);
  } catch {
    return null;
  }

  if (pathStat.isDirectory()) {
    return normalized.endsWith(path.sep) ? normalized : `${normalized}${path.sep}`;
  }

  if (!pathStat.isFile()) return null;

  const ext = path.extname(normalized).toLowerCase();
  if (OPENABLE_FILE_EXTENSIONS.has(ext) || isVideoExtension(ext)) return normalized;

  return null;
}

async function approveOpenedFilePath(filePath: string): Promise<void> {
  const pathStat = await stat(filePath);
  if (pathStat.isDirectory()) {
    approveDialogPath("installFolder", filePath);
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".fplay") {
    approveDialogPath("playlistImportFile", filePath);
    return;
  }

  if (ext === ".hero" || ext === ".round" || ext === ".fpack" || ext === ".torrent") {
    approveDialogPath("installSidecarFile", filePath);
    return;
  }

  if (isVideoExtension(ext)) {
    approveDialogPath("installVideoFile", filePath);
  }
}

async function queueOpenedFiles(filePaths: string[]): Promise<void> {
  const normalized = (
    await Promise.all(filePaths.map((filePath) => normalizeOpenedFilePath(filePath)))
  ).filter((filePath): filePath is string => Boolean(filePath));
  if (normalized.length === 0) return;

  for (const filePath of normalized) {
    await approveOpenedFilePath(filePath);
  }

  for (const filePath of new Set(normalized)) {
    if (!pendingOpenedFiles.includes(filePath)) pendingOpenedFiles.push(filePath);
  }
  flushPendingOpenedFiles();
}

async function queueOpenedFilesFromArgv(argv: readonly string[]): Promise<void> {
  await queueOpenedFiles(extractOpenedFileArguments(argv, { packaged: app.isPackaged }));
}

function flushPendingOpenedFiles(): void {
  if (!appOpenRendererReady || !mainWindowRef || mainWindowRef.isDestroyed()) {
    return;
  }

  if (pendingOpenedFiles.length === 0) return;

  const deliveredFiles = pendingOpenedFiles.splice(0, pendingOpenedFiles.length);
  mainWindowRef.webContents.send("app-open:files", deliveredFiles);
  const smokeLogPath = process.env.FLAND_OPEN_FILE_SMOKE_LOG?.trim();
  if (smokeLogPath) {
    void appendFile(
      smokeLogPath,
      `${deliveredFiles.map((filePath) => JSON.stringify(filePath)).join("\n")}\n`,
      "utf8"
    ).catch((error) => console.error("Failed to write opened-file smoke log", error));
  }
}

function queueAuthCallback(rawUrl: string): void {
  const normalized = normalizeMultiplayerAuthCallback(rawUrl);
  if (!normalized) return;

  if (mainWindowRef && !mainWindowRef.isDestroyed()) {
    mainWindowRef.webContents.send("auth:callback", normalized);
    return;
  }

  pendingAuthCallbacks.push(normalized);
}

function focusMainWindow(): void {
  const targetWindow = mainWindowRef ?? BrowserWindow.getAllWindows()[0] ?? null;
  if (!targetWindow) return;
  if (targetWindow.isMinimized()) {
    targetWindow.restore();
  }
  targetWindow.focus();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  void queueOpenedFilesFromArgv(process.argv).catch((error) => {
    console.error("Failed to queue opened files", error);
  });
  for (const arg of process.argv) {
    queueAuthCallback(arg);
  }

  app.on("second-instance", (_event, argv) => {
    void queueOpenedFilesFromArgv(argv).catch((error) => {
      console.error("Failed to queue opened files", error);
    });
    for (const arg of argv) {
      queueAuthCallback(arg);
    }
    focusMainWindow();
  });
}

app.on("open-file", (event, filePath) => {
  event.preventDefault();
  void queueOpenedFiles(
    extractOpenedFileArguments([process.execPath, filePath], { packaged: true })
  ).catch((error) => {
    console.error("Failed to queue opened file", error);
  });
  focusMainWindow();
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  queueAuthCallback(url);
  focusMainWindow();
});

function resolveRendererContentType(filePath: string): string {
  const extension = path.extname(filePath).toLowerCase();

  switch (extension) {
    case ".html":
      return "text/html; charset=utf-8";
    case ".js":
    case ".mjs":
    case ".cjs":
      return "text/javascript; charset=utf-8";
    case ".css":
      return "text/css; charset=utf-8";
    case ".json":
    case ".map":
      return "application/json; charset=utf-8";
    case ".svg":
      return "image/svg+xml";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".gif":
      return "image/gif";
    case ".ico":
      return "image/x-icon";
    case ".webp":
      return "image/webp";
    case ".woff":
      return "font/woff";
    case ".woff2":
      return "font/woff2";
    case ".txt":
    case ".md":
      return "text/plain; charset=utf-8";
    case ".webmanifest":
      return "application/manifest+json; charset=utf-8";
    case ".xml":
      return "application/xml; charset=utf-8";
    default:
      return "application/octet-stream";
  }
}

function resolveRendererPath(url: URL): string | null {
  const decodedPath = decodeURIComponent(url.pathname);
  const normalizedRelativePath = path.posix.normalize(decodedPath);
  const relativePath = normalizedRelativePath === "/" ? "/index.html" : normalizedRelativePath;

  if (
    !relativePath.startsWith("/") ||
    relativePath.includes("\0") ||
    relativePath.startsWith("/..") ||
    relativePath.includes("/../")
  ) {
    return null;
  }

  return path.join(RENDERER_DIST, relativePath.slice(1));
}

async function createRendererResponse(url: URL): Promise<Response> {
  const filePath = resolveRendererPath(url);
  if (!filePath) {
    return new Response("Not found", { status: 404 });
  }

  let fileStats;
  try {
    fileStats = await stat(filePath);
  } catch {
    return new Response("Not found", { status: 404 });
  }

  if (!fileStats.isFile()) {
    return new Response("Not found", { status: 404 });
  }

  const headers = new Headers({
    "Content-Length": `${fileStats.size}`,
    "Content-Type": resolveRendererContentType(filePath),
  });

  const stream = createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers,
  });
}

function registerFileProtocol(): void {
  protocol.handle("app", async (request: Request) => {
    const url = new URL(request.url);

    if (url.hostname === "external") {
      const response = await proxyExternalRequest(request);
      // Canvas reads are limited to our own renderer, including for authenticated streams.
      const origin = VITE_DEV_SERVER_URL ? new URL(VITE_DEV_SERVER_URL).origin : "app://renderer";
      const headers = new Headers(response.headers);
      headers.set("Access-Control-Allow-Origin", origin);
      return new Response(response.body, { status: response.status, headers });
    }

    if (url.hostname === "renderer") {
      return createRendererResponse(url);
    }

    if (url.hostname === "media") {
      const decoded = decodeURIComponent(url.pathname.slice(1));
      const normalizedPath =
        process.platform === "win32" && /^\/[A-Za-z]:/.test(decoded)
          ? path.normalize(decoded.slice(1))
          : path.normalize(decoded);
      const portablePath = resolvePortableLinkedPath(normalizedPath, userDataSuffix);

      return createMediaResponse(
        resolveExistingLocalMediaPath(portablePath ?? normalizedPath),
        request,
        url.searchParams
      );
    }

    return new Response("Not found", { status: 404 });
  });
}

function isSafeExternalUrl(target: string): boolean {
  try {
    const parsed = new URL(target);
    return (
      parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:"
    );
  } catch {
    return false;
  }
}

function isAllowedNavigationTarget(target: string): boolean {
  try {
    const parsed = new URL(target);

    if (parsed.protocol === "app:") {
      return parsed.hostname === "media" || parsed.hostname === "renderer";
    }

    if (isDevServerEnabled && VITE_DEV_SERVER_URL) {
      const devServerUrl = new URL(VITE_DEV_SERVER_URL);
      return parsed.origin === devServerUrl.origin;
    }

    return parsed.protocol === "file:";
  } catch {
    return false;
  }
}

function logRendererConsoleMessage(details: Electron.ConsoleMessageEvent): void {
  const level = String((details as unknown as { level?: unknown }).level ?? "").toLowerCase();
  const data = {
    level,
    sourceId: details.sourceId,
    lineNumber: details.lineNumber,
  };

  if (level.includes("error")) {
    debugLog.error("renderer-console", details.message, data);
  } else if (level.includes("warn")) {
    debugLog.warn("renderer-console", details.message, data);
  } else {
    debugLog.debug("renderer-console", details.message, data);
  }
}

function isAllowedSerialOrigin(origin: string): boolean {
  if (origin === "app://renderer") return true;
  if (!isDevServerEnabled || !VITE_DEV_SERVER_URL) return false;

  try {
    return origin === new URL(VITE_DEV_SERVER_URL).origin;
  } catch {
    return false;
  }
}

function configureSerialDeviceAccess(): void {
  session.defaultSession.setPermissionCheckHandler((_webContents, permission, requestingOrigin) => {
    return permission === "serial" && isAllowedSerialOrigin(requestingOrigin);
  });

  session.defaultSession.setPermissionRequestHandler(
    (_webContents, permission, callback, details) => {
      callback(String(permission) === "serial" && isAllowedSerialOrigin(details.requestingUrl));
    }
  );
}

function getSerialPortDisplayLabel(port: Electron.SerialPort): string {
  const portName = port.portName.trim();
  const displayName = port.displayName?.trim();
  if (displayName && portName && displayName !== portName) {
    return `${displayName} (${portName})`;
  }
  return displayName || portName || "Unnamed serial port";
}

async function createWindow(): Promise<BrowserWindow> {
  await installReactDevTools();

  configureSerialDeviceAccess();

  const mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    // Below this size the board, HUD and menus can no longer share the window
    // without overlapping; keep layouts within a range we actually design for.
    minWidth: 900,
    minHeight: 600,
    title: "Fap Land",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: !isDevServerEnabled,
      devTools: isDevelopmentToolsEnabled,
      webSecurity: true,
      allowRunningInsecureContent: false,
      spellcheck: false,
      // Keeping this false prevents Chromium from throttling its internal timer
      // resolution when the window is unfocused, which can stall the video decoder
      // pipeline mid-playback.
      backgroundThrottling: false,
    },
    backgroundColor: "#050508",
    autoHideMenuBar: true,
  });
  mainWindowRef = mainWindow;
  appOpenRendererReady = false;

  if (!trpcIpcHandler) {
    trpcIpcHandler = createIPCHandler({
      router: appRouter,
      windows: [mainWindow],
      createContext: async ({ event }) => ({ event }),
    });
  } else {
    trpcIpcHandler.attachWindow(mainWindow);
  }

  mainWindow.webContents.on("console-message", (details) => {
    logRendererConsoleMessage(details);
  });

  mainWindow.webContents.on("select-serial-port", (event, portList, _webContents, callback) => {
    event.preventDefault();
    void (async () => {
      debugLog.debug("tcode-serial", "Serial port selection requested", {
        portCount: portList.length,
        ports: portList.map((port) => ({
          portName: port.portName,
          displayName: port.displayName ?? null,
          vendorId: port.vendorId ?? null,
          productId: port.productId ?? null,
        })),
      });

      if (portList.length === 0) {
        selectedSerialPortMetadata = null;
        callback("");
        return;
      }

      const cancelId = portList.length;
      const result = await dialog.showMessageBox(mainWindow, {
        type: "question",
        title: "Choose TCode Serial Port",
        message: "Choose the serial port connected to your TCode device.",
        detail:
          process.platform === "linux"
            ? "USB serial devices usually appear as /dev/ttyUSB* or /dev/ttyACM*."
            : undefined,
        buttons: [...portList.map(getSerialPortDisplayLabel), "Cancel"],
        cancelId,
        defaultId: 0,
        noLink: true,
      });
      const selectedPort = portList[result.response];
      if (!selectedPort) {
        selectedSerialPortMetadata = null;
        debugLog.debug("tcode-serial", "Serial port selection cancelled");
        callback("");
        return;
      }

      selectedSerialPortMetadata = {
        portName: selectedPort.portName,
        displayName: selectedPort.displayName ?? null,
        vendorId: selectedPort.vendorId ?? null,
        productId: selectedPort.productId ?? null,
      };
      debugLog.info("tcode-serial", "Serial port selected", selectedSerialPortMetadata);
      callback(selectedPort.portId);
    })().catch((error) => {
      selectedSerialPortMetadata = null;
      debugLog.error("tcode-serial", "Failed to select serial port", error);
      callback("");
    });
  });

  // Forward renderer console logs to terminal during development
  if (isDevelopmentToolsEnabled) {
    mainWindow.webContents.on("console-message", (details) => {
      console.log(
        `[Renderer Console] ${details.sourceId}:${details.lineNumber} - ${details.message}`
      );
    });
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    } else {
      debugLog.warn("navigation", "Blocked unsafe window open", { url });
    }

    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (isAllowedNavigationTarget(url)) {
      return;
    }

    event.preventDefault();
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    } else {
      debugLog.warn("navigation", "Blocked unsafe navigation", { url });
    }
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error("[RendererProcessGone]", details);
    debugLog.error("renderer", "Renderer process gone", details);
  });

  mainWindow.on("unresponsive", () => {
    console.error("[RendererUnresponsive]", getRendererPerformanceState());
    debugLog.error("renderer", "Renderer unresponsive", getRendererPerformanceState());
  });

  mainWindow.on("responsive", () => {
    console.warn("[RendererResponsiveAgain]", getRendererPerformanceState());
    debugLog.warn("renderer", "Renderer responsive again", getRendererPerformanceState());
  });

  // Handle zoom shortcuts and F11 fullscreen toggle since we removed the default menu
  mainWindow.webContents.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown") return;

    if (input.key === "F11") {
      mainWindow.setFullScreen(!mainWindow.isFullScreen());
      event.preventDefault();
      return;
    }

    if (
      isDevelopmentToolsEnabled &&
      (input.key === "F12" ||
        (input.control && input.shift && input.key.toLowerCase() === "i") ||
        (input.meta && input.alt && input.key.toLowerCase() === "i"))
    ) {
      if (mainWindow.webContents.isDevToolsOpened()) {
        mainWindow.webContents.closeDevTools();
      } else {
        showRendererDevTools(mainWindow);
      }
      event.preventDefault();
      return;
    }

    if (input.control || input.meta) {
      if (input.key === "=" || input.key === "+") {
        changeWindowZoomLevel(mainWindow, WINDOW_ZOOM_STEP);
        event.preventDefault();
      } else if (input.key === "-") {
        changeWindowZoomLevel(mainWindow, -WINDOW_ZOOM_STEP);
        event.preventDefault();
      } else if (input.key.toLowerCase() === "o" || input.key === "0") {
        setWindowZoomLevel(mainWindow, 0);
        event.preventDefault();
      }
    }
  });

  if (isDevServerEnabled && VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadURL(PACKAGED_RENDERER_ENTRY_URL);
  }

  if (remoteDebuggingPort !== null) {
    mainWindow.webContents.once("did-finish-load", () => {
      setTimeout(() => {
        void logRemoteInspectorUrl(mainWindow);
      }, 250);
    });
  }

  mainWindow.on("closed", () => {
    if (performanceSnapshotTimer) {
      clearInterval(performanceSnapshotTimer);
      performanceSnapshotTimer = null;
    }
    if (rendererDevToolsWindowRef && !rendererDevToolsWindowRef.isDestroyed()) {
      rendererDevToolsWindowRef.close();
      rendererDevToolsWindowRef = null;
    }

    if (mainWindowRef === mainWindow) {
      mainWindowRef = null;
      appOpenRendererReady = false;
    }
  });

  if (!performanceSnapshotTimer) {
    performanceSnapshotTimer = setInterval(() => {
      const performanceState = getRendererPerformanceState();
      if (!performanceState.visible || performanceState.activity === "critical") {
        return;
      }

      const metrics = app.getAppMetrics();
      const currentWindow = mainWindowRef;
      const currentPid = currentWindow?.webContents.getOSProcessId();
      const rendererMetric = currentPid
        ? metrics.find((metric) => metric.pid === currentPid)
        : undefined;

      console.warn("[PerformanceSnapshot]", {
        rendererState: performanceState,
        appMetricsCount: metrics.length,
        rendererMetric,
      });
      debugLog.warn("performance", "Performance snapshot", {
        rendererState: performanceState,
        appMetricsCount: metrics.length,
        rendererMetric,
      });
    }, 60_000);
  }

  mainWindow.webContents.on("did-start-loading", () => {
    if (mainWindowRef === mainWindow) {
      appOpenRendererReady = false;
    }
  });

  return mainWindow;
}

function broadcastUpdateState() {
  subscribeToUpdateState((state) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send("updates:state", state);
    }
  });
}

function broadcastEroScriptsLoginStatus() {
  subscribeToEroScriptsLoginStatus((status) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send("eroscripts:login-status", status);
    }
  });
}

function registerWindowControlsIpc() {
  ipcMain.handle("window:isFullscreen", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    return win?.isFullScreen() ?? false;
  });

  ipcMain.handle("window:setFullscreen", (event, value: boolean) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    win.setFullScreen(Boolean(value));
    return win.isFullScreen();
  });

  ipcMain.handle("window:toggleFullscreen", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    win.setFullScreen(!win.isFullScreen());
    return win.isFullScreen();
  });

  ipcMain.handle("window:getZoomPercent", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return 100;
    return getWindowZoomPercent(win);
  });

  ipcMain.handle("window:zoomIn", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return 100;
    return changeWindowZoomLevel(win, WINDOW_ZOOM_STEP);
  });

  ipcMain.handle("window:zoomOut", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return 100;
    return changeWindowZoomLevel(win, -WINDOW_ZOOM_STEP);
  });

  ipcMain.handle("window:resetZoom", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return 100;
    return setWindowZoomLevel(win, 0);
  });

  ipcMain.handle("window:close", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return false;
    win.close();
    return true;
  });

  ipcMain.handle(
    "performance:updateState",
    (
      _event,
      state: {
        route: string;
        visible: boolean;
        activity: "critical" | "interactive" | "idle";
      }
    ) => {
      const previous = getRendererPerformanceState();
      const next = setRendererPerformanceState(state);
      if (
        previous.route !== next.route ||
        previous.visible !== next.visible ||
        previous.activity !== next.activity
      ) {
        console.log("[RendererPerformanceState]", next);
        debugLog.debug("performance", "Renderer performance state changed", next);
      }
    }
  );

  ipcMain.handle("debug:renderer-error", (_event, payload: unknown) => {
    debugLog.error("renderer", "Renderer error", payload);
  });

  ipcMain.handle("debug:video-event", (_event, payload: unknown) => {
    debugLog.debug("video", "Renderer video event", payload);
  });

  ipcMain.handle("debug:tcode-serial-event", (_event, payload: unknown) => {
    debugLog.debug("tcode-serial", "Renderer serial event", payload);
  });

  ipcMain.handle("serial:get-selected-port-metadata", () => selectedSerialPortMetadata);

  ipcMain.handle("tcode-udp:connect", (_event, input: unknown) => connectTCodeUdp(input));
  ipcMain.on("tcode-udp:send", (_event, command: unknown) => sendTCodeUdp(command));
  ipcMain.handle("tcode-udp:disconnect", () => {
    disconnectTCodeUdp();
    return { success: true };
  });
}

function registerDialogIpc() {
  ipcMain.handle("dialog:selectFolders", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Auto-Scan Folders",
      properties: ["openDirectory", "multiSelections", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return [] as string[];
    }

    for (const filePath of result.filePaths) {
      approveDialogPath("installFolder", filePath);
    }

    return result.filePaths;
  });

  ipcMain.handle("dialog:selectInstallImportFile", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Import File",
      properties: ["openFile"],
      filters: [
        { name: "F-Land Import Files", extensions: ["hero", "round", "fplay", "fpack"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    const filePath = result.filePaths[0] ?? null;
    if (!filePath) {
      return null;
    }

    await approveOpenedFilePath(filePath);
    return filePath;
  });

  ipcMain.handle("dialog:selectTorrentFile", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Open Torrent",
      properties: ["openFile"],
      filters: [{ name: "Torrent Metadata", extensions: ["torrent"] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return null;
    const filePath = result.filePaths[0] ?? null;
    if (filePath) approveDialogPath("installSidecarFile", filePath);
    return filePath;
  });

  ipcMain.handle("dialog:selectAcquisitionDownloadDirectory", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Choose acquisition download folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  ipcMain.handle("dialog:selectPlaylistImportFile", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Import Playlist",
      properties: ["openFile"],
      filters: [{ name: "F-Land Playlist", extensions: ["fplay"] }],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    const filePath = result.filePaths[0] ?? null;
    if (filePath) {
      approveDialogPath("playlistImportFile", filePath);
    }

    return filePath;
  });

  ipcMain.handle("dialog:selectPlaylistExportPath", async (event, defaultName?: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options = {
      title: "Export Playlist",
      defaultPath:
        defaultName && defaultName.trim().length > 0 ? `${defaultName}.fplay` : undefined,
      filters: [{ name: "F-Land Playlist", extensions: ["fplay"] }],
    };
    const result = win
      ? await dialog.showSaveDialog(win, options)
      : await dialog.showSaveDialog(options);

    if (result.canceled) {
      return null;
    }

    const filePath = result.filePath ?? null;
    if (filePath) {
      approveDialogPath("playlistExportFile", filePath);
    }

    return filePath;
  });

  ipcMain.handle("dialog:selectPlaylistExportDirectory", async (event, defaultName?: string) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title:
        defaultName && defaultName.trim().length > 0
          ? `Choose export folder for ${defaultName}`
          : "Choose export folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    const directoryPath = result.filePaths[0] ?? null;
    if (directoryPath) {
      approveDialogPath("playlistExportDirectory", directoryPath);
    }

    return directoryPath;
  });

  ipcMain.handle("dialog:selectFpackExtractionDirectory", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Choose fpack extraction folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectWebsiteVideoCacheDirectory", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Choose website video cache folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectEroScriptsCacheDirectory", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Choose EroScripts download cache folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectMusicCacheDirectory", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Choose music cache folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectMoaningCacheDirectory", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Choose moaning cache folder",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) {
      return null;
    }

    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectStashFallbackFiles", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Local Stash Copies",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Videos and Funscripts", extensions: [...SUPPORTED_VIDEO_EXTENSIONS, "funscript"] }],
    };
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options);
    return result.canceled ? [] : result.filePaths;
  });

  ipcMain.handle("dialog:selectConverterVideoFile", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Source Video",
      properties: ["openFile"],
      filters: [
        { name: "Video Files", extensions: SUPPORTED_VIDEO_EXTENSIONS },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectMapBackgroundFile", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Map Background",
      properties: ["openFile"],
      filters: [
        { name: "Images", extensions: ["png", "jpg", "jpeg", "webp", "gif", "avif", "bmp", "svg"] },
        { name: "Videos", extensions: ["mp4", "webm", "mov", "m4v", "mkv"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectMusicFiles", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Music Files",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Audio Files", extensions: ["mp3", "m4a", "aac", "ogg", "wav", "flac"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return [] as string[];
    return result.filePaths;
  });

  ipcMain.handle("dialog:selectMoaningFiles", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Moaning Files",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "Audio Files", extensions: ["mp3", "m4a", "aac", "ogg", "wav", "flac"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return [] as string[];
    return result.filePaths;
  });

  ipcMain.handle("music:addFromUrl", async (_event, url: string) => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      throw new Error("URL is required.");
    }
    if (!isSupportedMusicUrl(trimmedUrl)) {
      throw new Error("Unsupported URL. Only HTTP(S) URLs supported by yt-dlp are allowed.");
    }
    const result = await downloadMusicFromUrl(trimmedUrl);
    return { filePath: result.filePath, title: result.title };
  });

  ipcMain.handle("music:addPlaylistFromUrl", async (_event, url: string) => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      throw new Error("URL is required.");
    }
    if (!isSupportedMusicUrl(trimmedUrl)) {
      throw new Error("Unsupported URL. Only HTTP(S) URLs supported by yt-dlp are allowed.");
    }
    const result = await downloadPlaylistFromUrl(trimmedUrl);
    return {
      playlistTitle: result.playlistTitle,
      totalTracks: result.totalTracks,
      tracks: result.tracks,
      errors: result.errors,
    };
  });

  ipcMain.handle("moaning:addFromUrl", async (_event, url: string) => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      throw new Error("URL is required.");
    }
    if (!isSupportedMusicUrl(trimmedUrl)) {
      throw new Error("Unsupported URL. Only HTTP(S) URLs supported by yt-dlp are allowed.");
    }
    const result = await downloadMusicFromUrl(trimmedUrl);
    return { filePath: result.filePath, title: result.title };
  });

  ipcMain.handle("moaning:addPlaylistFromUrl", async (_event, url: string) => {
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      throw new Error("URL is required.");
    }
    if (!isSupportedMusicUrl(trimmedUrl)) {
      throw new Error("Unsupported URL. Only HTTP(S) URLs supported by yt-dlp are allowed.");
    }
    const result = await downloadPlaylistFromUrl(trimmedUrl);
    return {
      playlistTitle: result.playlistTitle,
      totalTracks: result.totalTracks,
      tracks: result.tracks,
      errors: result.errors,
    };
  });

  ipcMain.handle("dialog:selectConverterFunscriptFile", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Funscript (Optional)",
      properties: ["openFile"],
      filters: [
        { name: "Funscript", extensions: ["funscript", "json"] },
        { name: "All Files", extensions: ["*"] },
      ],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);
    if (result.canceled) return null;
    return result.filePaths[0] ?? null;
  });

  ipcMain.handle("dialog:selectMigrationTargetDirectory", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Choose Migration Target Directory",
      properties: ["openDirectory", "createDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) return null;

    const filePath = result.filePaths[0] ?? null;
    if (filePath) {
      approveDialogPath("migrationTargetDirectory", filePath);
    }
    return filePath;
  });

  ipcMain.handle("dialog:selectPortableInstallation", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const options: OpenDialogOptions = {
      title: "Select Portable Installation Directory",
      properties: ["openDirectory"],
    };
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options);

    if (result.canceled) return null;

    const filePath = result.filePaths[0] ?? null;
    if (filePath) {
      approveDialogPath("portableInstallation", filePath);
    }
    return filePath;
  });
}

function registerAppOpenIpc() {
  ipcMain.handle("app-open:consumePendingFiles", () => {
    return pendingOpenedFiles.splice(0, pendingOpenedFiles.length);
  });
  ipcMain.handle("app-open:openDroppedFiles", async (_event, rawFilePaths) => {
    const filePaths = Array.isArray(rawFilePaths)
      ? rawFilePaths.filter((filePath): filePath is string => typeof filePath === "string")
      : [];
    await queueOpenedFiles(filePaths);
  });
  ipcMain.handle("app-open:renderer-ready", () => {
    appOpenRendererReady = true;
    flushPendingOpenedFiles();
    flushPendingGpuRecoveryHint();
  });
}

function registerGpuRecoveryIpc() {
  ipcMain.handle("gpu:consumeRecoveryHint", () => {
    const result = pendingGpuRecoveryHint;
    pendingGpuRecoveryHint = false;
    return result;
  });
}

function flushPendingGpuRecoveryHint(): void {
  if (!appOpenRendererReady || !mainWindowRef || mainWindowRef.isDestroyed()) return;
  if (!pendingGpuRecoveryHint) return;

  pendingGpuRecoveryHint = false;
  mainWindowRef.webContents.send("gpu:recovery-hint", true);
}

function registerAuthCallbackIpc() {
  ipcMain.handle("auth:consumePendingCallback", () => {
    return pendingAuthCallbacks.shift() ?? null;
  });
}

function registerStartupRecoveryIpc() {
  ipcMain.handle("startup-recovery:enter", async () => {
    startupRecoveryActive = true;
    await mcpRuntime?.stop();
    stopContinuousPhashScan();
    stopContinuousWebsiteVideoScan();
    stopContinuousDatabaseBackup();
    stopContinuousSettingsBackup();
  });

  ipcMain.handle("startup-recovery:start-normal", async () => {
    if (startupRecoveryActive) {
      startupRecoveryActive = false;
      normalStartupPromise = null;
    }
    await runNormalStartupOnce();
  });

  ipcMain.handle("startup-recovery:status", () => getStartupRecoveryStatus());
  ipcMain.handle("startup-recovery:backup-database", () => backupDatabaseForRecovery());
  ipcMain.handle("startup-recovery:repair-database", () => repairDatabaseForRecovery());
  ipcMain.handle("startup-recovery:list-database-backups", () => listDatabaseBackups());
  ipcMain.handle("startup-recovery:restore-database-backup", (_event, backupId: unknown) => {
    if (typeof backupId !== "string") throw new Error("Invalid database backup identifier.");
    return restoreDatabaseBackup(backupId);
  });
  ipcMain.handle("startup-recovery:clear-caches", async () => {
    await session.defaultSession.clearCache();
    return clearRecoveryCaches();
  });
  ipcMain.handle("startup-recovery:reset-settings", () => resetSettingsForRecovery());
  ipcMain.handle("startup-recovery:reset-installation", (_event, keepDatabase: unknown) =>
    resetInstallationForRecovery({ keepDatabase: keepDatabase === true })
  );
  ipcMain.handle("startup-recovery:restart", () => {
    app.relaunch();
    app.exit(0);
  });
  ipcMain.handle("startup-recovery:get-always-recovery", () =>
    normalizeAlwaysRecoveryMode(safeStoreGet(ALWAYS_RECOVERY_MODE_KEY))
  );
  ipcMain.handle("startup-recovery:set-always-recovery", (_event, value: unknown) => {
    safeStoreSet(ALWAYS_RECOVERY_MODE_KEY, value === true);
  });
}

function registerGpuCrashHandlerOnce(): void {
  if (gpuCrashHandlerRegistered) return;
  gpuCrashHandlerRegistered = true;

  app.on("child-process-gone", (_event, details) => {
    if (details.type === "GPU") {
      const rendererRoute = getRendererRouteFromWindow(mainWindowRef);
      const payload = {
        details,
        renderer: getRendererPerformanceState(),
        rendererRoute,
        gpuDiagnostics: getGpuDiagnosticsSnapshot(),
      };
      if (isGameRendererRoute(rendererRoute)) {
        safeStoreSet(GRAPHICS_GPU_CRASH_HINT_PENDING_KEY, true);
      }
      console.error("[GpuProcessGone]", payload);
      debugLog.error("gpu", "GPU process gone", {
        ...payload,
      });
    }
  });
}

const FUNLINK_ID_KEY = "funlink.id";
// Funlink limits the icon data URI to 64 KiB.
const FUNLINK_ICON_LIMIT = 64 * 1024;

/** The stable install ID and icon that MultiFunPlayer shows in its connect prompt. */
function funlinkIdentity() {
  let id = safeStoreGet(FUNLINK_ID_KEY);
  if (typeof id !== "string" || !/^[A-Za-z0-9._-]{1,64}$/.test(id)) {
    id = randomUUID();
    safeStoreSet(FUNLINK_ID_KEY, id);
  }
  const logo = [RENDERER_DIST, path.join(APP_ROOT, "public")]
    .map((directory) => path.join(directory, "logo192.png"))
    .find((file) => existsSync(file));
  const image = logo ? nativeImage.createFromPath(logo) : null;
  const png =
    image && !image.isEmpty()
      ? image.resize({ width: 128, height: 128, quality: "good" }).toPNG()
      : null;
  const icon = png ? `data:image/png;base64,${png.toString("base64")}` : null;
  return {
    id: id as string,
    ...(icon && icon.length <= FUNLINK_ICON_LIMIT ? { icon } : {}),
  };
}

function runNormalStartupOnce(): Promise<void> {
  if (normalStartupPromise) return normalStartupPromise;

  normalStartupPromise = (async () => {
    await initStore();
    if (startupRecoveryActive) return;
    multifunplayerBridge.version = app.getVersion();
    multifunplayerBridge.funlink = funlinkIdentity();
    await startSavedBridge(
      multifunplayerBridge,
      safeStoreGet("multifunplayer.enabled"),
      safeStoreGet("multifunplayer.port")
    ).catch((error: unknown) => {
      console.error("MultiFunPlayer bridge failed to start", error);
    });
    debugLog.info("startup", "Store initialized");
    initializeDebugLogging();
    pendingGpuRecoveryHint = safeStoreGet(GRAPHICS_GPU_CRASH_HINT_PENDING_KEY) === true;
    if (pendingGpuRecoveryHint) {
      safeStoreSet(GRAPHICS_GPU_CRASH_HINT_PENDING_KEY, false);
      debugLog.warn("startup", "GPU crash recovery hint detected from previous session");
    }
    debugLog.info("startup", "Debug logging initialized", {
      graphicsCompatibility: readGraphicsCompatibilitySettings(),
      graphicsCompatibilityFlags,
      gpuRecoveryHintPending: pendingGpuRecoveryHint,
    });
    void initialGpuInfoReady
      .then(() => refreshGpuDiagnosticsSnapshot())
      .then((snapshot) => {
        debugLog.info("gpu", "Initial GPU diagnostics captured", snapshot);
      })
      .catch((error) => {
        debugLog.warn("gpu", "Failed to capture initial GPU diagnostics", {
          error: error instanceof Error ? error.message : String(error),
        });
      });
    initializePortableStorageDefaults(getStore());
    debugLog.info("startup", "Portable storage defaults applied");

    try {
      await ensureAppDatabaseReady();
      debugLog.info("startup", "Database ready");
    } catch (error) {
      debugLog.error("startup", "Database initialization failed", {
        error: error instanceof Error ? error.message : String(error),
        databaseUrl: resolveDatabaseUrlSafe(),
      });
      throw error;
    }
    if (startupRecoveryActive) return;

    await mcpRuntime?.start();

    try {
      const defaultSourcesPath = app.isPackaged
        ? path.join(process.resourcesPath, "acquisition-sources.txt")
        : path.join(app.getAppPath(), "acquisition-sources.txt");
      const result = await importDefaultAcquisitionSources(defaultSourcesPath);
      debugLog.info("acquisition", "Default acquisition sources imported", result);
    } catch (error) {
      debugLog.warn("acquisition", "Failed to import default acquisition sources", {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    broadcastUpdateState();
    broadcastEroScriptsLoginStatus();
    void initializeAppUpdater()
      .then(() => {
        debugLog.info("startup", "Updater initialized");
      })
      .catch((error) => {
        console.error("Startup update check failed", error);
        debugLog.error("startup", "Startup update check failed", error);
      });
    void scanInstallSources("startup")
      .then(() => {
        debugLog.info("startup", "Startup install scan completed");
      })
      .catch((error) => {
        console.error("Startup install scan failed", error);
        debugLog.error("startup", "Startup install scan failed", error);
      });
    startContinuousPhashScan();
    startContinuousWebsiteVideoScan();
    startContinuousDatabaseBackup();
    startContinuousSettingsBackup();
    void startAcquisitionService().catch((error) => {
      debugLog.error("acquisition", "Failed to start acquisition service", error);
    });
    registerGpuCrashHandlerOnce();
    flushPendingGpuRecoveryHint();
    debugLog.info("startup", "Background services started");
  })().catch((error) => {
    debugLog.error("startup", "runNormalStartupOnce failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    normalStartupPromise = null;
    throw error;
  });

  return normalStartupPromise;
}

function resolveDatabaseUrlSafe(): string {
  try {
    const url = resolveDatabaseUrl();
    return url.startsWith("file:") ? url : "<remote>";
  } catch {
    return "<unknown>";
  }
}

app
  .whenReady()
  .then(async () => {
    if (remoteDebuggingPort !== null) {
      console.log(
        `Chrome DevTools remote debugging available on http://127.0.0.1:${remoteDebuggingPort}`
      );
    }

    app.setAsDefaultProtocolClient("fland");
    registerFileProtocol();
    registerWindowControlsIpc();
    registerDialogIpc();
    registerAppOpenIpc();
    registerAuthCallbackIpc();
    registerGpuRecoveryIpc();
    registerStartupRecoveryIpc();
    mcpRuntime = installMcp(() => mainWindowRef);
    Menu.setApplicationMenu(null);
    await createWindow();

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow();
      }
    });
  })
  .catch((error) => {
    reportFatalStartupError(error);
    app.quit();
  });

app.on("window-all-closed", () => {
  stopContinuousDatabaseBackup();
  stopContinuousSettingsBackup();
  void stopAcquisitionService();
  if (process.platform !== "darwin") {
    app.quit();
  }
});

let bridgeStopped = false;
app.on("before-quit", (event) => {
  // A file health check runs FFmpeg for minutes; it must not outlive the app.
  cancelAllMediaHealthInspections();
  // Give MultiFunPlayer the bridge's goodbye before quitting, so its connect
  // card disappears at once. A hub that does not answer delays quitting by at
  // most the request timeout.
  if (!bridgeStopped && multifunplayerBridge.status().running) {
    event.preventDefault();
    bridgeStopped = true;
    void multifunplayerBridge.stop().finally(() => app.quit());
    return;
  }
  void multifunplayerBridge.stop();
  void mcpRuntime?.stop();
});

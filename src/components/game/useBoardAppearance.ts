import { useEffect, useRef, useState } from "react";

import { trpc } from "../../services/trpc";
import {
  GRAPHICS_DISABLE_WEBGL2_ENABLED_KEY,
  GRAPHICS_SAFE_MODE_ENABLED_KEY,
  normalizeGraphicsBoolean,
} from "../../constants/graphicsSettings";
import type { BoardCamera, BoardSkin } from "./boardPresentation";

const skinKey = "game.board.appearance";
const cameraKey = "game.board.camera";
export const skins = ["astral", "orbital"] as const;
export const cameras = ["follow", "steady", "overview"] as const;
type Factory = typeof import("./boardThree").createBoardSurface;

// Display preferences are local. In particular these must never enter a host's
// shared playlist, a network progress snapshot, or the simulation's random stream.
export function useBoardAppearance() {
  const [skin, setSkin] = useState<BoardSkin>("flat");
  const [camera, setCamera] = useState<BoardCamera>("follow");
  const [unavailable, setUnavailable] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const factory = useRef<Factory | null>(null);
  const requested = useRef<BoardSkin>("flat");
  const cameraRef = useRef<BoardCamera>("follow");
  const fail = () => {
    factory.current = null;
    requested.current = "flat";
    setSkin("flat");
    setUnavailable(true);
  };
  useEffect(() => {
    let active = true;
    const get = (key: string) => trpc.store.get.query({ key });
    void Promise.all([
      get(skinKey),
      get(cameraKey),
      get(GRAPHICS_SAFE_MODE_ENABLED_KEY),
      get(GRAPHICS_DISABLE_WEBGL2_ENABLED_KEY),
    ])
      .then(([style, view, safe, disabled]) => {
        if (!active) return;
        const blocked =
          normalizeGraphicsBoolean(safe) ||
          normalizeGraphicsBoolean(disabled) ||
          !window.WebGL2RenderingContext;
        setUnavailable(blocked);
        const choice = blocked ? "flat" : style === "orbital" ? "orbital" : "astral";
        requested.current = choice;
        setSkin(choice);
        cameraRef.current = view === "steady" || view === "overview" ? view : "follow";
        setCamera(cameraRef.current);
        setLoaded(true);
      })
      .catch((error) => {
        if (active) {
          console.warn("Board preferences unavailable", error);
          setLoaded(true);
          fail();
        }
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (skin === "flat" || factory.current) return;
    let active = true;
    void import("./boardThree")
      .then((module) => {
        if (active) factory.current = module.createBoardSurface;
      })
      .catch((error) => {
        if (active) {
          console.warn("3D board unavailable", error);
          fail();
        }
      });
    return () => {
      active = false;
    };
  }, [skin]);
  const save = (key: string, value: string) => {
    void trpc.store.set
      .mutate({ key, value })
      .catch((error) => console.warn("Could not save board preference", error));
  };
  return {
    camera,
    skin,
    requested,
    cameraRef,
    factory,
    unavailable,
    loaded,
    fail,
    chooseSkin(value: (typeof skins)[number]) {
      requested.current = value;
      setSkin(value);
      save(skinKey, value);
    },
    chooseCamera(value: BoardCamera) {
      cameraRef.current = value;
      setCamera(value);
      save(cameraKey, value);
    },
  };
}

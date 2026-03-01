/* eslint-disable react-hooks/refs -- deliberate "latest props" pattern: the forwarding
   proxies and the previous stabilised values must be updated during render, see below. */
import { useRef } from "react";

type AnyFunction = (...args: unknown[]) => unknown;

type StableState = {
  latest: Record<string, unknown>;
  proxies: Map<string, AnyFunction>;
  previous: Record<string, unknown>;
};

function shallowEqualArrays(a: readonly unknown[], b: readonly unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let index = 0; index < a.length; index += 1) {
    if (!Object.is(a[index], b[index])) return false;
  }
  return true;
}

function shallowEqualObjects(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const aKeys = Object.keys(a);
  if (aKeys.length !== Object.keys(b).length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b, key) || !Object.is(a[key], b[key])) return false;
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readPath(root: Record<string, unknown>, path: readonly string[]): unknown {
  let current: unknown = root;
  for (const segment of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[segment];
  }
  return current;
}

function getProxy(state: StableState, path: readonly string[]): AnyFunction {
  const id = path.join("\u0000");
  let proxy = state.proxies.get(id);
  if (!proxy) {
    proxy = (...args: unknown[]) => {
      // Always call the callback from the newest render, so hosts that pass inline
      // closures keep their exact behaviour.
      const fn = readPath(state.latest, path);
      return typeof fn === "function" ? (fn as AnyFunction)(...args) : undefined;
    };
    state.proxies.set(id, proxy);
  }
  return proxy;
}

function stabiliseObject(
  state: StableState,
  path: readonly string[],
  value: Record<string, unknown>,
  previous: unknown
): Record<string, unknown> {
  const previousObject = isPlainObject(previous) ? previous : null;
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const field = value[key];
    next[key] = typeof field === "function" ? getProxy(state, [...path, key]) : field;
  }
  return previousObject && shallowEqualObjects(previousObject, next) ? previousObject : next;
}

export type StableOverlayPropsOptions<P> = {
  /** Plain-object props compared field by field (their function fields are proxied too). */
  valueObjectKeys?: readonly (keyof P & string)[];
  /** Array props compared item by item. */
  valueArrayKeys?: readonly (keyof P & string)[];
};

/**
 * Returns props whose identities only change when something meaningful changed, so a
 * `memo` child is not re-rendered by hosts that rebuild inline callbacks / option objects on
 * every render. Function props (and function fields of `valueObjectKeys` props) are replaced
 * by stable forwarding proxies; presence (function vs undefined) is preserved. Every other
 * prop keeps its own identity, so identity-driven effects (e.g. a new `activeRound`) work.
 */
export function useStableOverlayProps<P extends object>(
  props: P,
  { valueObjectKeys = [], valueArrayKeys = [] }: StableOverlayPropsOptions<P> = {}
): P {
  const stateRef = useRef<StableState | null>(null);
  if (stateRef.current === null) {
    stateRef.current = { latest: {}, proxies: new Map(), previous: {} };
  }
  const state = stateRef.current;
  const source = props as Record<string, unknown>;
  // Updated during render on purpose: callbacks invoked by the child's effects in this same
  // commit must already see this render's props.
  state.latest = source;

  const next: Record<string, unknown> = {};
  for (const key of Object.keys(source)) {
    const value = source[key];
    const previous = state.previous[key];
    if (typeof value === "function") {
      next[key] = getProxy(state, [key]);
    } else if (isPlainObject(value) && (valueObjectKeys as readonly string[]).includes(key)) {
      next[key] = stabiliseObject(state, [key], value, previous);
    } else if (
      Array.isArray(value) &&
      Array.isArray(previous) &&
      (valueArrayKeys as readonly string[]).includes(key) &&
      shallowEqualArrays(previous, value)
    ) {
      next[key] = previous;
    } else {
      next[key] = value;
    }
  }
  state.previous = next;
  return next as P;
}

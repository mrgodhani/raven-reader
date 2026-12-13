// The bridge declaration form (spec/SPEC-bridge-capabilities.md). One declaration per capability
// names its calls and push events; the preload, main and the renderer port all derive from it, so
// a channel is never written by hand. No Electron import and no DOM: the preload bundles this.
//
//   export const update = capability('update', {
//     check: call<() => Promise<void>>(),
//     setPrefs: call<(prefs: UpdatePrefs) => Promise<void>>(),
//     onStatus: event<UpdateStatus>() // channel `update:status`
//   })

/** Any call signature. `never[]` accepts every parameter list without `any`. */
type CallFn = (...args: never[]) => Promise<unknown>

// The signature and payload are phantom: optional fields that exist only in the type, so the
// runtime value is the kind alone.
export interface Call<F extends CallFn = CallFn> {
  readonly kind: 'call'
  readonly __call?: F
}

export interface Event<P = unknown> {
  readonly kind: 'event'
  readonly __event?: P
}

export type Member = Call | Event

export interface Capability<N extends string = string, M extends Members = Members> {
  readonly name: N
  readonly members: M
}

type Members = Record<string, Member>

export function call<F extends CallFn>(): Call<F> {
  return { kind: 'call' }
}

export function event<P>(): Event<P> {
  return { kind: 'event' }
}

const CAPABILITY_NAME = /^[a-z][A-Za-z0-9]*$/
const EVENT_NAME = /^on[A-Z][A-Za-z0-9]*$/
const CALL_NAME = /^[a-z][A-Za-z0-9]*$/

/**
 * Declares a capability. Events must be named `on<Thing>` and calls must not be, so a member's
 * kind shows in its name and no two calls (or two events) derive the same channel. A call and an
 * event may share one (`status` and `onStatus` are both `update:status`, as today): a call goes
 * renderer to main through `handle`, an event main to renderer through `send`, so they never meet.
 */
export function capability<N extends string, M extends Members>(
  name: N,
  members: M
): Capability<N, M> {
  if (!CAPABILITY_NAME.test(name)) throw new Error(`Bad capability name: ${name}`)
  for (const [member, decl] of Object.entries(members)) {
    const ok = decl.kind === 'event' ? EVENT_NAME.test(member) : !/^on[A-Z]/.test(member)
    if (!ok || !CALL_NAME.test(member)) {
      throw new Error(`Bad ${decl.kind} name on ${name}: ${member}`)
    }
  }
  return Object.freeze({ name, members: Object.freeze(members) })
}

/**
 * The only place a channel is built: `<capability>:<call>`, or for an event `onStatus` the
 * capability's `status`, which keeps today's `update:status`, `ai:job` and the rest.
 */
export function channelOf<C extends Capability>(
  cap: C,
  member: keyof C['members'] & string
): string {
  const decl = cap.members[member]
  if (!decl) throw new Error(`${cap.name} declares no ${member}`)
  if (decl.kind === 'call') return `${cap.name}:${member}`
  return `${cap.name}:${member.charAt(2).toLowerCase()}${member.slice(3)}`
}

type CallKeys<C extends Capability> = {
  [K in keyof C['members']]: C['members'][K] extends Call ? K : never
}[keyof C['members']]

/** The names of a capability's push events (`onStatus`, …). */
export type EventKeys<C extends Capability> = {
  [K in keyof C['members']]: C['members'][K] extends Event ? K : never
}[keyof C['members']] &
  string

/** What an event carries. */
export type PayloadOf<D> = D extends Event<infer P> ? P : never

/** What the renderer sees: calls keep their signature; an event takes a listener. */
export type ApiOf<C extends Capability> = {
  -readonly [K in keyof C['members']]: C['members'][K] extends Call<infer F>
    ? F
    : C['members'][K] extends Event<infer P>
      ? (listener: (payload: P) => void) => () => void
      : never
}

type Reply<D> = D extends Call<infer F> ? Awaited<ReturnType<F>> : never

/**
 * What main implements: exactly the calls. Arguments are `unknown`, so a handler must check
 * them rather than trust the renderer's types. Members are function-typed properties, not
 * methods, so `strictFunctionTypes` rejects a handler whose parameter is narrower than unknown.
 */
export type HandlersOf<C extends Capability> = {
  -readonly [K in CallKeys<C>]: (
    ...args: unknown[]
  ) => Reply<C['members'][K]> | Promise<Reply<C['members'][K]>>
}

/** What dev:web answers with outside Electron: the same surface the renderer sees. */
export type FallbackOf<C extends Capability> = ApiOf<C>

/** `H` with every key `T` lacks forced to never, so an extra member fails to type-check. */
export type Exact<H, T> = H & Record<Exclude<keyof H, keyof T>, never>

/**
 * Checks a handler object against its declaration: none missing, none extra, none trusting an
 * argument type. A plain annotation misses extras on an object that isn't a fresh literal (a
 * factory's return), so registration takes its handlers through this same constraint.
 */
export function defineHandlers<C extends Capability, H extends HandlersOf<C>>(
  cap: C,
  handlers: Exact<H, HandlersOf<C>>
): H {
  void cap
  return handlers
}

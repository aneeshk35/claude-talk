/** What the row above the prompt shows. Null when there is no call. */
export type Call = { url: string; isJoined: boolean; isCloud: boolean }

declare module 'claude-code' {
  interface PluginState {
    talk: { call: Shaped<Call | null> }
  }
}

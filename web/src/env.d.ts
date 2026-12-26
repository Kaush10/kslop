interface ImportMetaEnv {
  /** The API to talk to. The live one when unset. */
  readonly VITE_API_BASE?: string
  /** Shows the test account button. Only the local API accepts it. */
  readonly VITE_MOCK_AUTH?: string
}

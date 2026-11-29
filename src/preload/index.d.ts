import type { RavenApi } from '../shared/types'

declare global {
  interface Window {
    api?: RavenApi
  }
}

export {}

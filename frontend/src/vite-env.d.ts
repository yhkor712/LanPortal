export {}

import type { PreloadAPI } from '../electron/preload'

declare global {
  interface Window {
    lanportal: PreloadAPI
  }
}

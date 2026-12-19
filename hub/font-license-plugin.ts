import { readFileSync } from "node:fs"
import type { Plugin } from "vite"

export const monaSansFont = "MonaSansVF-opsz-wght.woff2"
export const monaSansLicense = "MonaSans-LICENSE.txt"

// The SIL Open Font License requires its text to travel with every copy of the font.
export function fontLicensePlugin(): Plugin {
  return {
    name: "replica:font-license",
    apply: "build",
    generateBundle(_, bundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== "asset" || !output.names.includes(monaSansFont)) continue
        this.emitFile({
          type: "asset",
          fileName: output.fileName.replace(/[^/]*$/, monaSansLicense),
          source: readFileSync(
            new URL(`./client/tokens/fonts/${monaSansLicense}`, import.meta.url),
          ),
        })
      }
    },
  }
}

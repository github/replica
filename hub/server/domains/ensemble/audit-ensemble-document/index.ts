import {
  ensembleDocumentByteLimit,
  ensembleForbiddenElements,
  ensembleUrlAttributes,
} from "../constants.ts"
import { readDocumentFacets } from "../read-document-facets/index.ts"
import type { EnsembleDocumentFacets } from "../read-document-facets/types.ts"
import type { EnsembleViolation } from "../types.ts"

const forbiddenTagPattern = new RegExp(
  `<\\s*(${[...ensembleForbiddenElements].join("|")})(?![a-z0-9-])`,
  "gi",
)

export type EnsembleDocumentAudit =
  { ok: true; facets: EnsembleDocumentFacets } | { ok: false; violations: EnsembleViolation[] }

/**
 * Checks that a document can be shown in a sealed preview: one self-contained page that loads
 * nothing from a network and cannot frame, embed, or redirect to another document.
 */
export function auditEnsembleDocument(html: string): EnsembleDocumentAudit {
  if (Buffer.byteLength(html, "utf8") > ensembleDocumentByteLimit) {
    return failure({
      code: "document_too_large",
      message: `The document is larger than ${ensembleDocumentByteLimit} bytes.`,
    })
  }
  const parsed = readDocumentFacets(html)
  if (!parsed.ok) return failure({ code: "document_unparseable", message: parsed.message })

  const violations: EnsembleViolation[] = []
  const names = new Set(parsed.facets.tags.filter((tag) => tag.explicit).map((tag) => tag.name))
  for (const landmark of ["html", "head", "body"]) {
    if (!names.has(landmark)) {
      violations.push({
        code: "document_missing_landmarks",
        message: `The document has no <${landmark}> element.`,
      })
    }
  }
  // Checked in the source rather than the tree: browsers drop some of these tags, such as <frame>
  // inside <body>, so the policy must not depend on that repair. Matches inside text or comments
  // are refused too, which errs on the side of a sealed preview.
  for (const match of html.matchAll(forbiddenTagPattern)) {
    violations.push({
      code: "document_forbidden_element",
      message: `<${match[1]!.toLowerCase()}> elements are not allowed in a sealed preview.`,
    })
  }
  for (const tag of parsed.facets.tags) {
    for (const [attribute, value] of tag.attributes) {
      if (tag.name === "meta" && attribute === "http-equiv" && /refresh/i.test(value)) {
        violations.push({
          code: "document_forbidden_element",
          message: "Meta refresh redirects are not allowed.",
        })
      }
      const localName = attribute.slice(attribute.indexOf(":") + 1)
      const listUrl = localName === "srcset" || localName === "ping" || localName === "imagesrcset"
      if (listUrl ? value.trim() !== "" : ensembleUrlAttributes.has(localName) && !isSealedUrl(value)) {
        violations.push({
          code: "document_external_reference",
          message: `The ${attribute} attribute on <${tag.name}> must be a fragment or data URL.`,
        })
      }
      if (attribute === "style" && hasExternalCss(value)) {
        violations.push(externalCssViolation(tag.name))
      }
    }
  }
  for (const sheet of parsed.facets.styleSheets) {
    if (hasExternalCss(sheet)) violations.push(externalCssViolation("style"))
  }

  return violations.length ? { ok: false, violations } : { ok: true, facets: parsed.facets }
}

function isSealedUrl(value: string) {
  const url = value.trim().toLowerCase()
  return url === "" || url.startsWith("#") || url.startsWith("data:image/")
}

/**
 * Rejects CSS that could load a resource. Escapes are refused outright because CSS decodes them
 * before evaluating functions, so `\75rl(` is `url(`; string-URL functions such as image-set()
 * are refused because they load resources without url().
 */
function hasExternalCss(css: string) {
  if (css.includes("\\")) return true
  if (/@import|image-set\s*\(|(?:^|[^a-z-])src\s*\(/i.test(css)) return true
  for (const match of css.matchAll(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi)) {
    if (!isSealedUrl(match[2] ?? "")) return true
  }
  // An unmatched url( could hide a reference the pattern above cannot read.
  return /url\(/i.test(css.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, ""))
}

function externalCssViolation(element: string): EnsembleViolation {
  return {
    code: "document_external_reference",
    message: `Styles on <${element}> may not import or reference external resources.`,
  }
}

function failure(violation: EnsembleViolation): EnsembleDocumentAudit {
  return { ok: false, violations: [violation] }
}

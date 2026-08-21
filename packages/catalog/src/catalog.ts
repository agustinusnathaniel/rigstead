/**
 * The curated v0.1 Hermes catalog (PRD Phase 2).
 *
 * This module is the single source the CLI and resolver consume: the complete
 * collection of catalog entries in deterministic order, plus derived views of
 * descriptors and bindings. Entries are already decoded (each provider module
 * decodes at load time), so any malformed curated data fails at import.
 */
import type { CatalogEntry } from "./catalog-entry.ts";
import { hermesEntry } from "./providers/hermes.ts";
import { hermesWebuiEntry } from "./providers/hermes-webui.ts";
import { mnemosyneEntry } from "./providers/mnemosyne.ts";
import { openrouterEntry } from "./providers/openrouter.ts";
import { telegramEntry } from "./providers/telegram.ts";

/** The complete v0.1 catalog, in canonical curation order. */
export const v01Catalog: Array<CatalogEntry> = [
  hermesEntry,
  mnemosyneEntry,
  telegramEntry,
  hermesWebuiEntry,
  openrouterEntry,
];

/** Every descriptor in the v0.1 catalog, in curation order. */
export const v01Descriptors = v01Catalog.map((entry) => entry.descriptor);

/** Every binding contributed by the v0.1 catalog, in curation order. */
export const v01Bindings = v01Catalog.flatMap((entry) => entry.bindings ?? []);

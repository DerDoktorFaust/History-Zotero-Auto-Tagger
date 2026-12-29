# Verified Zenodo archive and citation metadata

Phase **9C — Zenodo Verification and Academic Citation Metadata Integration**
completed on **2026-12-29**. This supersedes the pre-archive plan at this path;
the owner-verified creator identity from that plan is retained.

## Published record

Verified against the [public record](https://zenodo.org/records/25764298), its
[metadata API](https://zenodo.org/api/records/25764298) and
[JSON export](https://zenodo.org/records/25764298/export/json).

| Field | Verified value |
|---|---|
| Title | History Zotero Auto-Tagger |
| Resource type and access | Software; published, open record and files |
| Creator | Goodwin, Christopher Thomas |
| Affiliation | Department of History, University of Florida |
| ORCID | [0000-0003-0723-6369](https://orcid.org/0000-0003-0723-6369) |
| Version | `v1.0.0`, corresponding to software version `1.0.0` |
| Publication date | 2026-12-29 |
| Version DOI | [10.5281/zenodo.25764298](https://doi.org/10.5281/zenodo.25764298) |
| Concept DOI | [10.5281/zenodo.25764297](https://doi.org/10.5281/zenodo.25764297) |
| Repository | [DerDoktorFaust/History-Zotero-Auto-Tagger](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger) |
| Related software | [Existing v1.0.0 tag](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/tree/v1.0.0), linked as `isSupplementTo` |
| Keywords | None in the published record; subject keywords are now supplied in the current CITATION.cff |
| Structured license | MIT (`mit-license` in the compatibility API; SPDX `mit` in the JSON export) |

The description identifies controlled scholarly tagging for historical research
in Zotero. It includes the institutional non-endorsement statement, MIT software
licensing, CC BY 4.0 vocabulary/documentation licensing, and a reference to
`LICENSING.md` for scope and third-party exceptions.

The concept DOI is explicitly identified by `conceptdoi`, `parent.pids.doi` and
`parent_doi` in the metadata, and the page labels it as representing all versions.
Its resolver was checked and leads to the current 1.0.0 record. Use it for the
project badge and general references. Use the version DOI for reproducible studies.

## Archived contents and integrity

Zenodo preserves one source ZIP named
`DerDoktorFaust/History-Zotero-Auto-Tagger-v1.0.0.zip`:

- **3,137,247 bytes**.
- Zenodo MD5: `db9080c8c428a8bcae172f6a8a41beb6`.
- Independently calculated SHA-256:
  `736f1734625b2b9b2021444c2e41eae1c144e5cd489995e422f603cea2973489`.
- All **266 files** match the existing tagged Git source byte for byte, with no
  extra files. Annotated tag object:
  `8fb3c111c7203837122817bf5ae309c7d852f50e`.
- Exact tagged commit: `084da88a32a4f9dac9b8369c1056df63dc938a89`.

The ZIP includes source, vocabulary, tests, documentation, screenshots,
`CITATION.cff`, the public-source map, `LICENSE`, `LICENSES/CC-BY-4.0.txt`,
`LICENSING.md` and `THIRD-PARTY-NOTICES.md`. Its inventory matches the explicit
public-source map at the tag. No local settings, research inputs, private
harnesses or historical Git archive are included. The XPI and `SHA256SUMS` remain
[GitHub release assets](https://github.com/DerDoktorFaust/History-Zotero-Auto-Tagger/releases/tag/v1.0.0);
they are not files in this Zenodo deposit.

The production XPI remains **317,119 bytes**, SHA-256
`1d11c8a8c6489e290859a1820f3d9fa64b4858d9f6b6fb850e5ff7c742948437`.
Phase 9C changes documentation/citation on the active public branch only, with
no rebuild, asset replacement, new release or change to the existing tag.

## Metadata limitations and citation policy

The published Notes field retains the pre-DOI CFF message saying no DOI was
assigned. That sentence is obsolete; the verified DOI fields above are
authoritative. The current [CITATION.cff](../../CITATION.cff) removes it.
The published record has no keywords. Current CFF keywords describe Zotero,
historical research, digital humanities, controlled vocabularies, scholarly
tagging and local language models; they are not claimed as existing Zenodo
keywords. Updating the current branch does not update an existing deposit.

The structured MIT field describes the software but does not express the
combined distribution's component scope. The description and archived notices
preserve that distinction: original software is MIT; original vocabulary and
public documentation are CC BY 4.0; third-party terms remain applicable. See
[LICENSING.md](../../LICENSING.md). CFF 1.2.0 treats a license array as alternatives,
so the citation file retains the component explanation in its abstract rather
than implying an OR license choice.

These limitations were documented during verification. No Zenodo metadata or
deposited files were edited in this documentation-only phase. A later metadata
correction should preserve the existing DOI and archived bytes; it does not
require another GitHub release or retagging. Software Heritage is separate;
its page status was waiting to be archived at verification, so no completed
Software Heritage archive is claimed.

Recommended version-specific citation:

> Goodwin, Christopher Thomas. 2026. *History Zotero Auto-Tagger*. Version 1.0.0.
> Zenodo. <https://doi.org/10.5281/zenodo.25764298>.

Record vocabulary **0.2.2**, model/configuration and human review procedure
alongside this citation. Affiliation identifies the creator's professional
association and does not imply institutional sponsorship, ownership or
endorsement. The academic title is not part of the formal citation name.

See [How to Cite](../../README.md#how-to-cite) and the
[future archival workflow](../developer-guide/zenodo-archiving.md).

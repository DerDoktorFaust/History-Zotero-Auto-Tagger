# Third-party notices

Zotero supplies the host APIs. The official Make It Red sample informed the
bootstrapped extension layout; the development record reports original plugin
code and no copied toolkit runtime. Zotero itself is not included in the XPI.
Reference: https://github.com/zotero/make-it-red

The Scholarly History Vocabulary contains four GND identifiers and their
Deutsche Biographie verification URLs. Retain those references. Linked pages and
biographies are external works and are not relicensed by this project.
Original vocabulary content is CC BY 4.0; see LICENSING.md and docs/provenance.md.
No third-party authority dataset has been identified as bundled wholesale.

Build/test tooling is installed separately under its upstream licenses. The
locked dependency inventory is in docs/dependency-licenses.json. No npm runtime
code is currently admitted by the production bundle input gate: only src/*.ts
and its subdirectories are allowed. esbuild and fflate run during building;
using fflate to create an archive does not distribute its implementation in that
archive. Source snapshots include manifests, not node_modules or dependency code.
If runtime imports or vendored files are added, review their actual bundled
contents and include required full license texts and copyright notices here.

Structural/editorial references: OCLC FAST, Library of Congress Subject Headings,
PeriodO, Getty TGN/AAT, GND, ICPSR thesauri, Bibliography of British and Irish
History and Historical Abstracts. Consultation does not transfer ownership of
those resources. See docs/provenance.md for terms and unresolved checks.

# Zenodo archiving and DOI updates

[Developer guide](index.md) · [Release safeguards](release-packaging.md) ·
[Verified 1.0.0 archive](../planning/zenodo-metadata.md)

The public repository's GitHub–Zenodo integration is enabled. Publishing an
authorized GitHub release sends an event to Zenodo, which processes the tagged
source and assigns a version DOI within the existing version series. Ordinary
commits and pushes do not create an archive. The stable concept DOI is
[10.5281/zenodo.25764297](https://doi.org/10.5281/zenodo.25764297); each archived
version has its own DOI. Follow the separate [Zotero update feed procedure](release-packaging.md#publish-and-verify-the-zotero-update-feed) after verifying the public XPI.

## Before a future release

1. Verify the active public repository identity and that it remains enabled in
   the owner's Zenodo GitHub settings. Check for an existing record for the
   proposed version. Private historical archives are outside this workflow.
2. Prepare the new version under the [release safeguards](release-packaging.md).
   Synchronize version metadata, changelog, release notes and documentation.
   Validate and inspect the public-source snapshot. New public files require
   entries in `config/public-source.json`.
3. Update `CITATION.cff` for the new version and actual publication date. Retain
   verified creator, affiliation, ORCID, description, component license
   explanation and keywords. Remove the previous version's top-level `doi` and
   `repository-artifact` until the new DOI is assigned; update version-specific
   wording in `message`. Keep the concept DOI identifier and badge. Never attach
   an older version DOI to new software or guess a DOI from record numbers.
4. Validate against the
   [CFF 1.2.0 schema](https://raw.githubusercontent.com/citation-file-format/citation-file-format/1.2.0/schema.json).
   CFF's license array expresses alternatives, not component scope; retain the
   abstract's explanation, `LICENSING.md`, both license texts and third-party
   notices. Check the metadata Zenodo actually imports. This project uses CFF;
   if `.zenodo.json` is deliberately introduced later, Zenodo gives it precedence
   and ignores CFF for archival metadata.
5. Obtain the release authorization required by the existing safeguards for the
   exact source, new tag and asset bytes. Complete applicable checks and verify
   the XPI/checksum file before publication. Use a new version tag for new
   software; preserve existing tags and artifacts.

## Publish and verify archival

1. Create the authorized GitHub release as a draft, attach reviewed assets, and
   verify filenames, sizes and SHA-256 digests before publishing. Keep the tag
   fixed to the verified commit.
2. Open the repository in Zenodo's GitHub settings. Allow processing time, then
   confirm **Published** and open its DOI. A webhook timeout alone does not
   establish failure: check integration status and records before retrying.
   Do not routinely recreate releases to update citation metadata.
3. Verify title, creator, affiliation, ORCID, version, date, description,
   keywords, license, component notices and GitHub association. Confirm the
   concept DOI still identifies the existing version series. Inspect the
   integration's Errors tab for failures. Check Software Heritage status
   separately from successful Zenodo publication.
4. Download the deposited source archive, verify its advertised size/checksum,
   calculate SHA-256, and compare every file against the tagged source and
   public-source map. Inventory the actual deposit: 1.0.0 archived a source ZIP,
   not the XPI/checksum assets. Verify those downloads separately on GitHub.

## After the version DOI is issued

1. Read both DOIs from the published record/API. Set CFF's top-level `doi` to the
   new **version DOI**, `repository-artifact` to its record, and confirm
   `version` and `date-released` against publication. Keep the concept DOI in
   `identifiers` with its all-versions description.
2. Update README's version citation, record link and date; retain the stable
   concept badge and explain the DOI distinction. Record verification and any
   metadata omissions. Affiliation does not imply institutional endorsement.
3. Validate CFF, documentation links, DOI/badge links and public-source inclusion.
   Commit and push the citation/documentation update on the active public
   branch. The assigned DOI arrives after the source was tagged: preserve that
   tag, archived source and published XPI. Documentation commits do not change
   the deposited files or record metadata retroactively.
4. Correct an existing record's metadata through Zenodo with appropriate
   authorization, preserving the DOI and deposited files. Record differences
   between current metadata and the frozen CFF inside the original source ZIP.

## Official references

- [Archive a release from GitHub or GitLab](https://help.zenodo.org/docs/vcs/archive-software/vcs-upload/)
- [CITATION.cff support and metadata precedence](https://help.zenodo.org/docs/vcs/describe-software/citation-file/)
- [Software license metadata selection](https://support.zenodo.org/help/en-gb/24-github-integration/149-how-to-specify-a-license-for-a-software-record-on-github)

Phase 9C verified the existing 1.0.0 archive and updated documentation only.
Executing the future release steps above is not part of that closeout.

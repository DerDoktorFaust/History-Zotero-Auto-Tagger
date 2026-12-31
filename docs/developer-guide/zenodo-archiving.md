# Zenodo archiving and DOI updates

[Developer guide](index.md) · [Release safeguards](release-packaging.md) ·
[Verified 1.0.0 archive](../planning/zenodo-metadata.md)

The public repository's GitHub–Zenodo integration is enabled. Publishing an
authorized GitHub release sends an event to Zenodo, which processes the tagged
source and assigns a version DOI within the existing version series. Ordinary
commits and pushes do not create an archive. The stable concept DOI is
[10.5281/zenodo.25764297](https://doi.org/10.5281/zenodo.25764297); each archived
version has its own DOI. Follow the separate [Zotero update feed procedure](release-packaging.md#publish-and-verify-the-zotero-update-feed) after verifying the public XPI.

## Release preparation and archival

Use the [interactive release command](release-packaging.md#publish-a-release-from-the-terminal).
It sets the candidate version and date in `CITATION.cff`, preserves the creator
and concept DOI, and removes the previous version DOI and archive URL before
creating the new tag. The GitHub draft is published only after its assets have
been verified. The GitHub–Zenodo integration then archives the tagged source.
Versioned Zotero XPIs and checksums are separate GitHub Release assets.

Keep the project's existing Zenodo integration enabled. Zenodo uses CFF for this
repository. A future `.zenodo.json` would take precedence and needs a deliberate
change to this procedure. Preserve component licensing in `LICENSING.md` and the
CFF abstract, and review Zenodo's imported metadata when it is relevant to the
release.

## Synchronize the version DOI

On a clean `main` synchronized with `origin/main`, run:

```sh
npm run release:sync-doi -- --dry-run
npm run release:sync-doi
```

The command checks the current package version against its published GitHub tag
and looks for that version in the project's Zenodo concept series. A matching
record must identify the exact tagged GitHub repository and carry the existing
concept DOI. If the archive is still processing, the command exits successfully
without editing citation files. Retry later. For webhook failures, check the
repository in Zenodo's integration settings and its Errors tab.

Review the verified version DOI, record URL, and files to be updated. Type the
displayed phrase, such as `sync v1.1.4`, to commit and push the changes.
The command validates CFF and the public-source snapshot before asking for
confirmation. It updates the current citation in README and the version's
release notes. Historical citations and the concept DOI remain available.
If publication happened on a later UTC date than preparation, the DOI sync uses
the actual GitHub publication date for current citation metadata.

The assigned DOI arrives after publication, so these metadata changes are made
on `main`; the original tag, archive, and XPI remain intact. Rerun the same
command to resume an interrupted citation push. See
[release recovery](release-packaging.md#resume-or-troubleshoot) for lock and
recovery files.

When an archive inventory or scholarly verification is needed, compare the
deposited source against the exact tag and its public-source manifest. Confirm
creator, affiliation, ORCID, description and licensing in the actual record.
Handle any corrections within Zenodo separately and preserve the DOI and
archived files. Software Heritage archival status is a separate check.

## Official references

- [Archive a release from GitHub or GitLab](https://help.zenodo.org/docs/vcs/archive-software/vcs-upload/)
- [CITATION.cff support and metadata precedence](https://help.zenodo.org/docs/vcs/describe-software/citation-file/)
- [Software license metadata selection](https://support.zenodo.org/help/en-gb/24-github-integration/149-how-to-specify-a-license-for-a-software-record-on-github)

Phase 9C verified the existing 1.0.0 archive and updated documentation only.
Executing the future release steps above is not part of that closeout.

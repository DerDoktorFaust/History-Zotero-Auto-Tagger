# Planned Zenodo creator metadata

The owner verified and authorized the following public creator metadata on
2026-12-29. This document records metadata for a future authorized archive.

The creator fragment below follows the [Zenodo deposit metadata format](https://developers.zenodo.org/#deposit-metadata).
It is not a complete deposit payload:

```json
{
  "creators": [
    {
      "name": "Goodwin, Christopher Thomas",
      "affiliation": "Department of History, University of Florida",
      "orcid": "0000-0003-0723-6369"
    }
  ]
}
```

The canonical ORCID URL is <https://orcid.org/0000-0003-0723-6369>.
The academic title, Assistant Instructional Professor, appears in the README
author section. It is not part of the formal citation name or Zenodo creator
name. CFF and this Zenodo creator format have no academic-title field.

Include the following statement in the eventual Zenodo description:

> Institutional affiliation identifies the creator's professional association and
> does not imply institutional sponsorship, ownership or endorsement of the software.

[CITATION.cff](../../CITATION.cff) uses the verified given name, family name,
affiliation and ORCID URL under the [CFF 1.2.0 schema](https://raw.githubusercontent.com/citation-file-format/citation-file-format/1.2.0/schema.json).
Its version is the prepared **1.0.0**, which remains unpublished pending owner
authorization. This metadata record does not initiate Zenodo integration.
Component license scope is described in its abstract and [LICENSING.md](../../LICENSING.md);
the CFF license array would imply alternative licenses, which does not represent
this project's component-specific licensing.

At archive preparation, confirm the actual title, version, publication date,
public repository URL, archive contents and component licensing against the
authorized release. Add a DOI only when assigned. No email, additional creator
details, funding, institutional rights claim or endorsement is inferred.
Publication and repository transition retain the existing
[release safeguards](../developer-guide/release-packaging.md).

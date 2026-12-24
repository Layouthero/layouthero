# LayoutHero licensing

Copyright (c) 2026 whereapp

## Decision of 17 December 2026

Original LayoutHero software and accompanying original documentation in revisions carrying this policy are offered under the [GNU Affero General Public License, version 3 only](LICENSE) (SPDX `AGPL-3.0-only`), unless a file or package explicitly provides different terms. This includes the editor, Rust engine, renderer, CLI and integrated tools. This decision supersedes earlier project plans referring to MIT. The license text controls.

The goal is to keep local use and commercial hosting possible while making modifications to networked versions available to their users. Section 13 requires operators who modify the program and let users interact with that version remotely over a network to prominently offer those users the Corresponding Source of that version at no charge over the network. Distribution also carries obligations under the license.

Anyone who hosts a modified version offers its users a visible link to the source of that exact version, with build and installation materials and without payment. For distributed builds, include notices and the license and satisfy the applicable source delivery requirements. Check dependencies and packaging before release.

## The hosted version of LayoutHero

Decision of 24 December 2026: the editor, the engine, the export, the command line and the MCP tools are open source under the license above. Accounts, teams, sync, payments and the server of a future hosted version are a separate product. Its code is not in the open-source repository and is not offered under AGPL. The copyright holder may combine the two; this gives nobody else a right to close a modified version of the editor. The open-source editor works without the hosted version.

Copies of code that were published earlier under AGPL keep that license.

## Earlier copies and exceptions

- The [previous MIT notice](LICENSES/MIT-legacy.txt) is retained for material previously supplied under MIT, including revision `3a1d625ca3f847f346aa0a88505187a4c70eaa97` of the earlier repository, which is no longer public. Existing MIT permissions remain available for those copies. The legacy notice does not grant MIT rights to new AGPL-only changes.
- Third-party libraries, fonts, examples and assets retain their own licenses and notices. No rights in third-party material are relicensed here.
- Independently authored SDKs or examples may be published under MIT after review. Rely on explicit package or file notices. Calling an interface an SDK does not change the license of the engine.
- Users retain their rights in their own designs. Using the editor alone does not place those designs under AGPL. Check the terms of any embedded code, fonts, templates and assets separately.
- No trademark license or endorsement is granted by this policy. Descriptive references remain subject to applicable law.

## Commercial alternatives and contributions

Commercial use is allowed under AGPL. For different terms, contact the repository maintainer through the [whereapp profile](https://github.com/whereapp). Alternative terms require a separate agreement covering code for which the licensor has sufficient rights. No proprietary license is granted by this notice.

Contributors retain their rights. An AGPL contribution alone does not authorize proprietary relicensing. Before accepting outside code for dual licensing, record appropriate separate permission from the relevant rights holders. Keep signed agreements and personal data outside the public repository. Review any proposed private service or linked module for license compatibility before deployment. Repository boundaries alone do not decide whether software forms one covered work.

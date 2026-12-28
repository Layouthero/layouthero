// V5-E03 (0.3.10, Chinese in 0.3.11): the one place that names the CJK fonts of the build: Noto Sans CJK 2.004,
// the region subset files, unchanged. They are not in Git: `node scripts/fonts/fetch-emoji-font.mts` puts
// them into `apps/web/public/fonts/`. Another font is another value here (and, when its letters differ from
// those a document was drawn with, another document feature).

const SOURCE = "https://raw.githubusercontent.com/notofonts/noto-cjk/f8d157532fbfaeda587e826d4cd5b21a49186f7c/Sans/SubsetOTF";

export const CJK_FONTS = [
  { language: "ja", weight: 400, source: `${SOURCE}/JP/NotoSansJP-Regular.otf`, sha256: "dff723ba59d57d136764a04b9b2d03205544f7cd785a711442d6d2d085ac5073", bytes: 4_533_028 },
  { language: "ja", weight: 700, source: `${SOURCE}/JP/NotoSansJP-Bold.otf`, sha256: "1b0edfb500b73a4fa8a4fcaae1bbbd403994e08e73e3e0da37e70d3853f42c5f", bytes: 4_656_448 },
  { language: "ko", weight: 400, source: `${SOURCE}/KR/NotoSansKR-Regular.otf`, sha256: "69975a0ac8472717870aefeab0a4d52739308d90856b9955313b2ad5e0148d68", bytes: 4_644_748 },
  { language: "ko", weight: 700, source: `${SOURCE}/KR/NotoSansKR-Bold.otf`, sha256: "5a6ceb287ed2fc6cfc6213144ebea68cbd94b20fc9eb873d8486493bf02d9bda", bytes: 4_816_044 },
  { language: "zh-Hans", weight: 400, source: `${SOURCE}/SC/NotoSansSC-Regular.otf`, sha256: "faa6c9df652116dde789d351359f3d7e5d2285a2b2a1f04a2d7244df706d5ea9", bytes: 8_331_336 },
  { language: "zh-Hans", weight: 700, source: `${SOURCE}/SC/NotoSansSC-Bold.otf`, sha256: "c6cb5a93abaa9edc8ee7463b7ebb7f42d618d40e6ed2f7a5371c97b0b64767c0", bytes: 8_543_168 },
  { language: "zh-Hant", weight: 400, source: `${SOURCE}/TC/NotoSansTC-Regular.otf`, sha256: "5bab0cb3c1cf89dde07c4a95a4054b195afbcfe784d69d75c340780712237537", bytes: 5_683_368 },
  { language: "zh-Hant", weight: 700, source: `${SOURCE}/TC/NotoSansTC-Bold.otf`, sha256: "55420b259eb119bf5f2a0aadba10cf9d736c12d64ab93e78546d69ef5f43558b", bytes: 5_839_972 },
] as const;

export type CjkFont = (typeof CJK_FONTS)[number];

/** The file in the app's `fonts/` folder and in an export. The name changes with the font. */
export const cjkFontFile = (font: CjkFont): string => `cjk-${font.language}-${font.weight}-${font.sha256.slice(0, 16)}.otf`;

export const CJK_FONT_NOTICE_FILE = "cjk-noto-sans-2.004.LICENSE.txt";

/** The license lines that go wherever one of the files goes. */
export const CJK_FONT_NOTICE = `© 2014-2021 Adobe (http://www.adobe.com/).

This Font Software is licensed under the SIL Open Font License,
Version 1.1.

This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL

-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font
creation efforts of academic and linguistic communities, and to
provide a free and open framework in which fonts may be shared and
improved in partnership with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded,
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply to
any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software
components as distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to,
deleting, or substituting -- in part or in whole -- any of the
components of the Original Version, by changing formats or by porting
the Font Software to a new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed,
modify, redistribute, and sell modified and unmodified copies of the
Font Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components, in
Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the
corresponding Copyright Holder. This restriction only applies to the
primary font name as presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created using
the Font Software.

TERMINATION
This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER
THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.`;

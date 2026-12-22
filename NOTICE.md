# Notices

Replica's own code is licensed under the [MIT License](LICENSE). Replica also includes a third-party font and a third-party AI review rubric that use different licenses.

## Fonts

Hub, Storybook, and the Replica prototype canvas include this font file, unchanged, from the [Mona Sans v2.0.27 release](https://github.com/github/mona-sans/releases/tag/v2.0.27). It is `fonts/webfonts/variable/MonaSansVF[opsz,wght].woff2` from that release's webfonts archive, renamed for URLs. Its license, the `OFL.txt` that accompanies the font in that archive, ships unchanged beside each copy as `MonaSans-LICENSE.txt`: in `hub/client/tokens/fonts/`, in the Hub and Storybook builds, and in `.github/extensions/replica-prototype/assets/`.

| Font | Files | Source | License |
| --- | --- | --- | --- |
| Mona Sans | `MonaSansVF-opsz-wght.woff2` | [github/mona-sans](https://github.com/github/mona-sans) | SIL Open Font License 1.1 |

Copyright notice:

```text
Copyright 2022 The Mona Sans Project Authors (https://github.com/github/mona-sans), with Reserved Font Name "Mona"
```

## AI review rubric

The codex reviewer in `packages/review` includes OpenAI Codex's review rubric in its instructions. The rubric comes from [openai/codex](https://github.com/openai/codex) and uses the Apache License 2.0. These files from OpenAI Codex ship unchanged in `packages/review/reviewers/codex/`:

- [`rubric.md`](packages/review/reviewers/codex/rubric.md): the rubric.
- [`LICENSE`](packages/review/reviewers/codex/LICENSE): the Apache License 2.0 text.
- [`NOTICE`](packages/review/reviewers/codex/NOTICE): OpenAI Codex's notice file.

[`SOURCE.md`](packages/review/reviewers/codex/SOURCE.md) in the same folder records which Codex file and commit the rubric came from. The folder's `adapter.md` is Replica's own.

Copyright notice:

```text
OpenAI Codex
Copyright 2025 OpenAI
```

## SIL Open Font License 1.1

```text
This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
https://openfontlicense.org


-----------------------------------------------------------
SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007
-----------------------------------------------------------

PREAMBLE
The goals of the Open Font License (OFL) are to stimulate worldwide
development of collaborative font projects, to support the font creation
efforts of academic and linguistic communities, and to provide a free and
open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and
redistributed freely as long as they are not sold by themselves. The
fonts, including any derivative works, can be bundled, embedded, 
redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives,
however, cannot be released under any other type of license. The
requirement for fonts to remain under this license does not apply
to any document created using the fonts or their derivatives.

DEFINITIONS
"Font Software" refers to the set of files released by the Copyright
Holder(s) under this license and clearly marked as such. This may
include source files, build scripts and documentation.

"Reserved Font Name" refers to any names specified as such after the
copyright statement(s).

"Original Version" refers to the collection of Font Software components as
distributed by the Copyright Holder(s).

"Modified Version" refers to any derivative made by adding to, deleting,
or substituting -- in part or in whole -- any of the components of the
Original Version, by changing formats or by porting the Font Software to a
new environment.

"Author" refers to any designer, engineer, programmer, technical
writer or other person who contributed to the Font Software.

PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining
a copy of the Font Software, to use, study, copy, merge, embed, modify,
redistribute, and sell modified and unmodified copies of the Font
Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components,
in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled,
redistributed and/or sold with any software, provided that each copy
contains the above copyright notice and this license. These can be
included either as stand-alone text files, human-readable headers or
in the appropriate machine-readable metadata fields within text or
binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font
Name(s) unless explicit written permission is granted by the corresponding
Copyright Holder. This restriction only applies to the primary font name as
presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font
Software shall not be used to promote, endorse or advertise any
Modified Version, except to acknowledge the contribution(s) of the
Copyright Holder(s) and the Author(s) or with their explicit written
permission.

5) The Font Software, modified or unmodified, in part or in whole,
must be distributed entirely under this license, and must not be
distributed under any other license. The requirement for fonts to
remain under this license does not apply to any document created
using the Font Software.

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
OTHER DEALINGS IN THE FONT SOFTWARE.
```

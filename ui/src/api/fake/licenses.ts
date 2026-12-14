import type { LicenseNotices, LicensedPackage } from "../types"

/**
 * What the fake answers for GET /api/licenses: the shape the binary serves
 * (`backend/notices`), with Kubernetic's own NOTICE and a few packages of
 * each ecosystem. The demo package ships its own in full, beside its code
 * (`dist/THIRD_PARTY_NOTICES`, from `vite.notices.ts`).
 */

const NOTICE = `Kubernetic
Copyright (c) 2026-present Harbur Cloud Solutions S.L.

Kubernetic is licensed under the Apache License, Version 2.0 (LICENSE),
except for the ee/ and ui/src/ee/ directories, which are licensed under the
Kubernetic Enterprise Edition (EE) License (ee/LICENSE).

It includes software developed by third parties, each under its own
license. Their copyright notices and license texts are in
THIRD_PARTY_NOTICES.
`

const mit = (holder: string) => `MIT License

Copyright (c) ${holder}

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
`

const APACHE = `                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION
…`

const BSD3 = (holder: string) => `Copyright ${holder}. All rights reserved.

Redistribution and use in source and binary forms, with or without
modification, are permitted provided that the following conditions are
met:
…`

const pkg = (ecosystem: LicensedPackage["ecosystem"], name: string, version: string, license: string, text: string): LicensedPackage => ({
  name,
  version,
  ecosystem,
  license,
  files: [{ name: "LICENSE", text }],
})

export const FAKE_LICENSES: LicenseNotices = {
  notice: NOTICE,
  license: `Copyright (c) 2026-present Harbur Cloud Solutions S.L.\n\n${APACHE}`,
  eeLicense: "The Kubernetic Enterprise Edition (EE) License\n…",
  packages: [
    pkg("go", "Go standard library", "go1.26.10", "BSD-3-Clause", BSD3("2009 The Go Authors")),
    pkg("go", "github.com/danielgtaylor/huma/v2", "v2.41.0", "MIT", mit("2020 Daniel G. Taylor")),
    pkg("go", "k8s.io/client-go", "v0.37.3", "Apache-2.0", APACHE),
    pkg("go", "golang.org/x/oauth2", "v0.38.0", "BSD-3-Clause", BSD3("2009 The Go Authors")),
    pkg("npm", "@fontsource-variable/geist", "5.3.1", "OFL-1.1", "Copyright 2024 The Geist Project Authors\n\nThis Font Software is licensed under the SIL Open Font License, Version 1.1.\n…"),
    pkg("npm", "@tanstack/react-query", "5.108.6", "MIT", mit("2021-present Tanner Linsley")),
    pkg("npm", "lucide-react", "1.88.0", "ISC", "ISC License\n\nCopyright (c) for portions of Lucide are held by Cole Bemis 2013-2022 as part of Feather (MIT).\n…"),
    pkg("npm", "react", "19.3.1", "MIT", mit("Meta Platforms, Inc. and affiliates.")),
  ],
}

/*
 * Settings › Licenses: what the app ships that others made, and on what
 * terms. `OFL_TEXT` is `assets/fonts/OFL.txt` verbatim (the OFL asks for the
 * license to travel with the font); a unit test keeps the two the same, and
 * another checks every dependency in package.json is covered below.
 */

export interface LicenseEntry {
  title: string;
  license: string;
  detail: string;
  /** npm packages this entry covers (checked against package.json). */
  packages?: string[];
}

/** The app itself, the font and the exercise data. */
export const PROJECT_LICENSES: LicenseEntry[] = [
  {
    title: 'MacroTracker',
    license: 'MIT License',
    detail: 'This app and its server. Source: github.com/saching13/macrotracker-server',
  },
  {
    title: 'Figtree',
    license: 'SIL Open Font License 1.1',
    detail:
      'Copyright 2022 The Figtree Project Authors (github.com/erikdkennedy/figtree). The license text is below.',
  },
  {
    title: 'free-exercise-db',
    license: 'The Unlicense (public domain)',
    detail:
      'The exercise catalog’s names, muscles and equipment, and its start and end position pictures, come from github.com/yuhonas/free-exercise-db. The pictures download from your server when shown; none are bundled. Pictures your server’s owner added carry their own license.',
  },
  {
    title: 'Body graph',
    license: 'MIT License',
    detail: 'Original art drawn for this app, part of MacroTracker.',
  },
];

/** Open-source libraries inside the app, grouped. */
export const LIBRARY_LICENSES: LicenseEntry[] = [
  {
    title: 'React Native and React',
    license: 'MIT License',
    detail: 'Meta Platforms, Inc. and affiliates; includes the Hermes JavaScript engine (MIT).',
    packages: ['react-native', 'react', 'react-dom'],
  },
  {
    title: 'Expo SDK and Expo Router',
    license: 'MIT License',
    detail:
      '650 Industries, Inc. (Expo): the native modules for SQLite, secure storage, notifications, haptics and more.',
    packages: ['expo', 'expo-*', '@expo/log-box', '@expo/metro-runtime', '@expo/ui'],
  },
  {
    title: 'Material Symbols',
    license: 'Apache License 2.0',
    detail: 'Google: the icons on Android, inside expo-symbols.',
  },
  {
    title: 'Ionicons (@expo/vector-icons)',
    license: 'MIT License',
    detail: 'Ionic (icons) and Expo (the React Native wrapper).',
    packages: ['@expo/vector-icons'],
  },
  {
    title: 'React Native Screens, Safe Area Context, SVG',
    license: 'MIT License',
    detail: 'Software Mansion, Th3rdwave and the react-native-svg authors.',
    packages: ['react-native-screens', 'react-native-safe-area-context', 'react-native-svg'],
  },
  {
    title: 'Drizzle ORM',
    license: 'Apache License 2.0',
    detail: 'Drizzle Team: the local database’s schema and queries.',
    packages: ['drizzle-orm'],
  },
  {
    title: 'SQLite',
    license: 'Public domain',
    detail: 'The local database engine, inside expo-sqlite.',
  },
  {
    title: 'Zod and openapi-fetch',
    license: 'MIT License',
    detail: 'Validation and the typed API client, shared with the web app.',
  },
];

export const OFL_TEXT = `Copyright 2022 The Figtree Project Authors (https://github.com/erikdkennedy/figtree)

This Font Software is licensed under the SIL Open Font License, Version 1.1.
This license is copied below, and is also available with a FAQ at:
http://scripts.sil.org/OFL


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
`;

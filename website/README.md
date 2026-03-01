# Fapland user guide

[Read in Markdown](src/index.md) or build searchable HTML with mdBook 0.5 from repository root.

```sh
mdbook build website
```

Open `website/book/index.html`. Build stays local. Only `website/src` supplies book content.

Edit [contents](src/SUMMARY.md) when adding chapters. Keep paths relative. Include a labeled screenshot or worked diagram in every task section. Check narrow screens and enlarged views. Use fictional data. Capture UI from isolated test fixtures. Never capture live profiles, filenames, account details, media, invite codes or credentials. Verify links, images and rendered pages before release.

Run `npx vitest run website/guide.test.ts` to check navigation, pictures, JSON snippets and sample playlist behavior.

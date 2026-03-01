# Fapland user guide

[Read online](https://faplandpartydev.github.io/FapLand-Party-Edition/) or [read in Markdown](src/index.md). Build searchable HTML with mdBook 0.5 from repository root.

```sh
mdbook build website
```

Open `website/book/index.html`. Only `website/src` supplies book content.

Edit [contents](src/SUMMARY.md) when adding chapters. Keep paths relative. Include a labeled screenshot or worked diagram in every task section. Check narrow screens and enlarged views. Use fictional data. Capture UI from isolated test fixtures. Never capture live profiles, filenames, account details, media, invite codes or credentials. Verify links, images and rendered pages before release.

Run `npx vitest run website/guide.test.ts` to check navigation, pictures, JSON snippets and sample playlist behavior.

## Publish

GitHub Actions rebuilds the guide when a push to `main` changes `website/` or the [publishing workflow](../.github/workflows/guide.yml). Only `website/book/` goes to GitHub Pages.

Select **GitHub Actions** under **Settings > Pages > Source** once. To publish again, open **Actions > Publish Fapland user guide > Run workflow** and choose `main`.

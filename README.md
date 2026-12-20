# UsefulTools Lab

UsefulTools is a collection of browser-based tools for everyday tasks and learning.

The Lab repository is the development source. Changes pushed to `main` are built and deployed to the Lab preview site:

- Preview: https://usefultools-lab.pages.dev/
- Production: https://ysas4331.pages.dev/

The production repository is maintained separately. Changes are promoted from this repository to production through the production repository's GitHub Actions workflow.

## Features

- Tool directory with search and navigation
- Favorites and browsing history stored in the user's browser
- Theme and accent-color settings
- Backup and restore of local settings and data
- Responsive layout for desktop and mobile
- SPA navigation between tools

## Project structure

```text
UsefulTools-Lab/
├── assets/
│   ├── scripts/       # Shared scripts, routing and runtime
│   ├── styles/        # Shared stylesheets
│   ├── favicon.svg
│   ├── manifest.json
│   └── tools.json     # Tool registry
├── components/        # Shared Web Components
├── managers/          # Shared UI managers
├── tools/             # Individual tools
│   ├── base-converter/
│   ├── character-counter/
│   ├── image-editor/
│   ├── json-formatter/
│   ├── media-player/
│   ├── typing/
│   └── web-playground/
├── _headers            # Lab-specific response headers (including noindex)
└── .github/workflows/
    └── deploy.yml     # Build and deploy the Lab preview
```

## Adding or updating a tool

1. Add or edit the tool under `tools/<tool-id>/`.
2. Register the tool in `assets/tools.json`.
3. Add shared UI components under `tools/components/` when they are specific to tool pages, or under `components/` when they are shared site-wide.
4. Push the changes to `main`.

The GitHub Actions workflow builds and minifies the site, then deploys it to Cloudflare Pages.

## Technologies

- HTML, CSS and JavaScript (ES modules)
- Web Components
- IndexedDB
- Lucide icons
- LibDB

## Development notes

This project does not require a package manifest or a local npm build setup. The deployed preview is built by GitHub Actions.

The Lab deployment intentionally sends `noindex` response headers. It is a development preview and is not the public production site.

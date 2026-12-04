# tools.aem.live

[tools.aem.live](https://tools.aem.live/), provides administrative and development tools for AEM Edge Delivery Services (EDS).

## Environments
- Preview: https://main--helix-tools-website--adobe.aem.page/
- Live: https://main--helix-tools-website--adobe.aem.live/

## Installation

```sh
npm i
```

## Linting

```sh
npm run lint
```

## JavaScript contract checking

```sh
npm run typecheck
```

TypeScript checks selected shared JavaScript APIs through JSDoc to catch contract
mistakes during development. This is not a TypeScript migration or build step:
the site still runs `.js` directly, with no generated application code.
See [TESTING.md](TESTING.md#incremental-javascript-type-checking) for the purpose,
current coverage, and how to extend the checks.

## Local development

1. Create a new repository based on the `aem-boilerplate` template and add a mountpoint in the `fstab.yaml`
1. Add the [AEM Code Sync GitHub App](https://github.com/apps/aem-code-sync) to the repository
1. Install the [AEM CLI](https://github.com/adobe/helix-cli): `npm install -g @adobe/aem-cli`
1. Start AEM Proxy: `aem up` (opens your browser at `http://localhost:3000`)
1. Open the `helix-admin-website` directory in your favorite IDE and start coding :)

## Header banner

The header fetches `/banner.plain.html` on every page, including standalone tools.
When the response is HTTP 200 with non-empty HTML, its content appears above the navigation.
The banner uses a yellow background, black text and links, and medium padding.
An empty or non-200 response leaves the header unchanged. No page metadata is needed.

## Columns options

Use `Columns (top)` to align column cells at the top when displayed side by side.
Columns without this option remain vertically centered.

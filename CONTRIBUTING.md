# Contributing

Thanks for helping improve `paidmcp-template`.

## How to contribute

1. Open an issue first for substantial changes.
2. Keep PRs focused and easy to review.
3. Update docs/examples when behavior changes.
4. Run checks before opening a PR:

```bash
npm run check
npm run format:check
```

`create/` is the `create-paidmcp` package, with its own dependencies. Its tests build a project from the template in your checkout, so run them when you change `src/tools.ts` or `.env.example`:

```bash
cd create && npm ci && npm run check
```

To release it, bump the version in `create/package.json` (`npm version patch --no-git-tag-version` in `create/`) and merge: `.github/workflows/create.yml` publishes a version that is not on npm yet. It needs no npm token, because the package's [trusted publisher](https://docs.npmjs.com/trusted-publishers) setting on npmjs.com names this repository, the workflow file `create.yml` and the allowed action `npm publish`. npm drops a new setting that has not published anything within 2 days, so add it right before a release.

## PR checklist

- Clear summary of what changed and why
- Linked issue (if relevant)
- Local checks pass
- No secrets in commits

This repo is solo-maintained, so response times may vary.

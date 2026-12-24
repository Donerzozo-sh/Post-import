# Post Import

A static GitHub Pages build of the Post Import tool.

## GitHub Pages

1. Push the repository to GitHub.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, select **GitHub Actions**.
4. Push to `main`; the included workflow publishes the site automatically.

The site will be available at:

`https://donerzozo-sh.github.io/Post-import/`

## Notes

GitHub Pages hosts static files only. Direct Apify extraction remains available when a token is entered in the page. Cloudflare Worker-only endpoints for resolving Threads share links and downloading media into an import ZIP are disabled on the static build; use the original post URL and JSON export instead.

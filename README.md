<h1 align="center">
  <img src="web/app/src/assets/floway-blue.svg" alt="Floway logo" width="120" height="120"><br>
  Floway
</h1>

Floway is a self-hosted LLM API gateway for coding agents and API clients,
with a web dashboard. It connects GitHub Copilot, ChatGPT, Claude.ai,
Moonshot AI, Azure AI, custom HTTP upstreams, and Ollama through OpenAI,
Anthropic, and Gemini-compatible APIs.

## Deployment

### Cloudflare Workers

Ask your agent or follow the
[$deploy-to-cloudflare](.agents/skills/deploy-to-cloudflare/SKILL.md) skill yourself
to configure and deploy Floway to your Cloudflare account.

### Docker

```bash
git clone https://github.com/Menci/Floway.git
cd Floway
ADMIN_KEY='replace-with-a-secret' docker compose -f docker/docker-compose.yml up --build -d
```

Open <http://localhost:8788>, leave the username blank, and sign in with
`ADMIN_KEY`. Data persists in the `floway-data` volume.

### Dashboard OAuth (optional)

GitHub and LinuxDO OAuth sign-in are enabled through deployment environment
variables, so client secrets never enter the database, backups, or the repository.

| Variable | Purpose |
| --- | --- |
| `OAUTH_SITE_URL` | Public origin used to build callback URLs (for example `https://gateway.example.com`). |
| `OAUTH_ALLOW_SIGNUP` | Set to `false` to block new OAuth sign-ups and allow only pre-linked accounts (default `true`). |
| `OAUTH_DEFAULT_GROUP` | Optional group name or numeric ID assigned automatically to newly created OAuth users. |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth app credentials. |
| `LINUXDO_OAUTH_CLIENT_ID` / `LINUXDO_OAUTH_CLIENT_SECRET` | LinuxDO OAuth app credentials. |
| `GITHUB_OAUTH_REDIRECT_URI` / `LINUXDO_OAUTH_REDIRECT_URI` | Optional callback URI override; leave empty unless the OAuth app is registered with a path other than `<OAUTH_SITE_URL>/oauth/<provider>`. |

The default callback paths are `/oauth/github` and `/oauth/linuxdo`. Endpoint
overrides (`*_AUTHORIZE_URL`, `*_TOKEN_URL`, `*_USER_URL`) exist for self-hosted
proxies and tests. OAuth accounts start with no admin privileges and no password;
they inherit group and key permissions assigned in the dashboard.

### Podman/systemd

Ask your agent or follow the [deployment guide](docker/systemd/README.md) yourself
to run Floway as a systemd service with Podman.

## Usage

Add an upstream under **Providers → Upstreams**, then create a key under
**Services → API keys**. Use the API key in your client code or configure your
agents to use Floway as a provider through **Agent Setup**.

## Development

```bash
pnpm install
pnpm run dev:node
```

## License

MIT

## Sponsors

<a href="https://memoh.net/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset=".github/assets/sponsor-memoh-dark.svg">
    <img alt="Memoh — give your agent a cloud computer" src=".github/assets/sponsor-memoh-light.svg" width="100%">
  </picture>
</a>

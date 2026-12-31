This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

### Key providers and remote sync

Run `pnpm db:generate` and `pnpm db:push` after updating the local schema.
Configure providers under **Key 管理**. Enter a public HTTPS API base URL and a key. Use **获取模型** to retrieve the model list. Select the models you want to use in chat. The first selected model is the default. Chat uses the key marked **使用中**.

New OpenAI providers default to OpenAI Responses and `gpt-6.2-sol`. GPT imports put this model first and drop `gpt-5.5`. Image generation and editing models have independent selection controls under **图像模型**. Right-click an image model to test generation or editing after confirmation. **仅看用量** counts local chat sessions. Use **查余额** beside a key to query it and **保存** to keep the result. The refresh icon on a supplier row queries and saves the primary key’s balance immediately. **检测协议** tries OpenAI Responses, OpenAI Chat Completions, then Anthropic Messages, stopping at the first valid text reply. **测试单个模型** checks one model using the selected protocol, and **测试模型** checks the selected chat models sequentially. These actions send short generation requests and may incur charges. **保存** persists the selection, detected models and most recent test result per model.

#### Importing providers

Open **Key 管理 → 导入备份**, select a file and click **预览备份**. Review the selected providers and skipped counts before confirming. Filtering only changes which rows are visible. Use **全不选** before filtering to start with an empty selection.

- **CC Switch** accepts an exported SQL dump, a standalone SQLite snapshot from `~/.cc-switch/backups/`, or legacy JSON with per-app providers. The importer reads the provider records only and never executes the SQL dump.
- **Magpie** accepts a password-protected `.magpie-backup`, `providers.json` or automatic backup JSON. Enter the original export password for an encrypted file. Automatic backups normally omit keys. Providers without keys start disabled. Edit them to add a key and enable them.

The application server parses the file twice, once for preview and once for confirmation. Use a trusted server. Only selected providers are saved, including their usable API keys. The file, backup password, login sessions, usage history and routing rules are not stored. The limit is 64 MiB and 2,000 records per file. Deployment upload limits may be lower.

Each provider uses one supported HTTPS endpoint. Magpie's selected interface takes precedence, followed by Responses, Chat Completions and Anthropic Messages. Disabled secondary accounts and keys scoped to other protocols are excluded. Entries with matching URL, protocol and key are skipped. Existing providers are never overwritten. Import does not automatically sync changes.

#### Remote sync

To push providers from SQLite to PostgreSQL, apply the updated PostgreSQL schema to the remote database first. The production build does this automatically. In the local `.env`, set `POSTGRES_PRISMA_URL` to the remote connection string and `KEY_SYNC_USER_ID` to the local `User.id` allowed to sync. The remote database must have an account with the same email. Restart the dev server. The authenticated backend endpoint is `POST /api/keys/sync` with a JSON body of `{}`.

Sync pushes additions, edits, credentials, model lists, test results, and deletions. Repeating a push keeps records that are already up to date or newer on the remote database. Treat both databases as sensitive. Keep local databases containing real credentials out of commits.

#### Cloudflare R2 image storage

Create an R2 bucket, then create an R2 S3 API token scoped to that bucket with **Object Read & Write** permission. Add these server-side environment variables to local `.env` and the Vercel project's Production and Preview environments:

```dotenv
R2_ACCOUNT_ID="Cloudflare account ID"
R2_ACCESS_KEY_ID="R2 token access key ID"
R2_SECRET_ACCESS_KEY="R2 token secret access key"
R2_BUCKET_NAME="bucket name"
```

R2 uses the private bucket through Cloudflare's S3-compatible endpoint. Generated PNG, JPEG, and WebP images are stored under per-user object keys. Chat history keeps a protected application URL, and signed-in users can view their own images and use them as references for later image edits. Existing chat images remain available. Leave all four variables unset to keep using the existing database-backed image storage. Never add the access keys to client-side variables or commit them.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

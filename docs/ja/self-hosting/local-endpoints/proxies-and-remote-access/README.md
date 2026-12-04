---
title: "プロキシとリモートアクセス"
sidebar:
  label: "概要"
  groupLabel: "プロキシとリモートアクセス"
  order: 8
---

TomoriBotをローカルAPIプロキシ経由で接続するか、別のコンピューターで実行されているエンジンへ安全に接続します。

## ガイドを選択

1. [ChatMock](/self-hosting/local-endpoints/proxies-and-remote-access/setup-chatmock/)：お使いのマシン上でChatGPTを利用したブリッジを接続します。
2. [CLIProxyAPI](/self-hosting/local-endpoints/proxies-and-remote-access/setup-cliproxyapi/)：プロキシをインストールし、認可されたバックエンドからモデルを登録します。
3. [Cloudflare Tunnel](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/)：別ホストで稼働するボット向けに、ローカルエンジンへHTTPS URLを付与します。
4. [オプション：AccessとCaddy](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-access-and-caddy/)：個別の認証チェックとより厳格なAPIルーティングを追加します。

プロキシが必要な場合は、まずプロキシのガイドから始めてください。リモートアクセスは、ボットが別のマシンで実行されている場合にのみ設定してください。

## リモートアクセス方法を選択する
<!-- anchor: remote-access-methods -->

| 方法 | 自宅IP | ポートフォワーディング | TomoriBotでの利用 |
|---|---|---|---|
| Cloudflare名前付きトンネル | 非公開 | 不要 | 推奨：[Cloudflare Tunnelガイド](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/) |
| Cloudflareクイックトンネル（`trycloudflare.com`） | 非公開 | 不要 | テスト専用：アドレスが変わり、テキスト応答をストリーミングできません |
| リバースプロキシ（Caddy、nginx） | 公開 | 必要 | 動作しますが、ここにはガイドがありません |

リバースプロキシには、パブリックIPを指すドメイン上でLet's Encryptなどの信頼された証明書を用いたHTTPSが必要です。TomoriBotは平文のHTTP、自己署名証明書、およびIPアドレスのみの指定を拒否します。`/providers` から登録した場合はサーバー管理者を含め、URLを見た人は誰でも自宅のIPを特定できるため、`/personal providers` を使用してください。プロキシのポートのみをフォワーディングし、エンジンは `127.0.0.1` に保ったまま、キー認証付きで[TomoriBotが使用するルート](/self-hosting/local-endpoints/proxies-and-remote-access/cloudflare-tunnel/#configure-the-tunnel)のみを許可してください。

## アカウントのリスク
<!-- anchor: account-risk -->

:::danger[CLIアカウントプロキシの使用は自己責任で行ってください]
Codex、Claude Code、Antigravity、またはその他のCLIアカウントをサードパーティ製ブリッジ経由で使用すると、プロバイダーの利用規約に違反し、アカウントの停止や終了につながる可能性があります。有料サブスクリプションやログインの成功は、ボットや汎用APIとしての利用許可を意味しません。ご利用のプロバイダー、プラン、および認証方法に関するルールを確認してください。TomoriBotはアカウントの安全性について一切保証しません。
:::

プロバイダーによってルールが異なります：

- [OpenAIの利用規約](https://openai.com/policies/terms-of-use/)は個人アカウントの利用に適用され、APIおよびビジネスサービスには別の規約が適用されます。ご自身のCodexアカウントおよびブリッジのアクセス方法に適用される規約を確認してください。
- [Anthropicの認証ポリシー](https://code.claude.com/docs/en/legal-and-compliance#authentication-and-credential-use)は、サブスクリプションOAuthの利用やユーザーに代わって行うサードパーティ経由のルーティングを制限しています。サービスを構築する開発者には、APIキーまたはサポートされているクラウドプロバイダーの利用を案内しています。
- [GoogleのAntigravity利用規約](https://antigravity.google/terms)は、Antigravity OAuthブリッジなどのサードパーティによるアクセスを明示的に禁止しており、アカウントの停止または終了を認めています。このガイドではそのアクセス方法を推奨していません。

アクセス権限のあるバックエンドのみを使用してください。プロバイダーがサポートする統合については、可能な場合は[Gemini APIキー](https://ai.google.dev/gemini-api/docs/api-key)を使用するGoogleなどのTomoriBot組み込みプロバイダー、または認可されたAPIエンドポイントを使用してください。CLIProxyAPI、元のCLIまたはアプリケーション、およびアップストリームのモデルサービスはそれぞれ別個の製品です。

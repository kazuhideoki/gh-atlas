# gh-atlas

GitHub Issue の親子を入れ子のカードで、前提から後続への依存を矢印で表示します。リポジトリを切り替えて Issue マップと PR 一覧を利用できます。

## 使い方

GitHub でログインし、「リポジトリ管理」の「リポジトリを登録」から候補を絞り込んで登録します。`owner/repo` の手入力も使えます。候補はサーバーで最長5分キャッシュされ、ダイアログから再取得できます。追加直後は読み取り専用です。「GitHub の編集を許可」を選ぶと、GitHub の権限に応じて着手、タイトル変更、Close、依存編集、PR の Draft 切り替えやマージを操作できます。配置はリポジトリ別に保存されます。登録解除はこのインスタンスの配置とキャッシュを削除します。

## ローカルと着手フック

Node.js 22.13 以降と認証済みの GitHub CLI を用意します。

```sh
gh extension install kazuhideoki/gh-atlas
gh atlas serve
gh atlas start 123
```

対象 checkout の origin からリポジトリを判定します。`--repo owner/name` も指定できます。ポートは `--port 4311` で変更できます。初回起動時に依存を導入し、次回以降は依存・画面ソースの変更に応じて再構築します。ローカルでの配置はローカル SQLite に保存します。

Codex・Claude の UserPromptSubmit に `gh atlas hook`、Antigravity の PreInvocation に `gh atlas hook --antigravity` を設定します。先頭の `Issue 123`、`#123`、`gh-atlas: owner/name#123` を検出し、手元の gh 認証で Open Issue のステータスが未設定・Backlog・Todo の場合に In progress へ進めます。In review は維持します。フックは有効にした checkout で動作し、Site の編集ロックは Site 内の操作に適用されます。

Issue 詳細では Backlog / Todo / In progress / In review を選択できます。ステータスの変更には対象 Issue の編集権限（GitHub App では Issues: write）が必要です。`gh atlas start NUMBER --repo owner/name` もフックと同じ条件で着手し、更新後に GitHub から結果を読み直します。

既存の着手ラベルは手動で移行できます。GitHub で `is:issue is:open label:"atlas:started"` を検索し、実際に着手中の Issue を In progress に設定します。In review は維持し、Issue を再読み込みして状態を確認した後に旧ラベルを外してください。

## 所有者限定 Sites へのデプロイ

1インスタンスを1人の所有者が利用します。新しい所有者限定 Site に D1 を `DB` として割り当て、GitHub OAuth App の callback を Site の `/callback` に設定します。実行時変数は `GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`、GitHub の数値 ID `GH_ATLAS_OWNER_ID`、base64 で表した32バイトの乱数 `GH_ATLAS_SECRET` です。秘密値は Site の秘密変数に保存します。セッションはログイン時から最長7日間です。GitHub がそれより短いトークン有効期限を返した場合は、その期限に従います。「リポジトリ管理」からログアウトすると、現在のセッションが無効になります。Cookie 対応版への初回更新時は再ログインが必要です。

ホスト版を GitHub App 認証へ切り替える際は、候補取得用の実行時変数 `GITHUB_APP_SLUG` に App の slug を設定します。

```sh
npm ci
npm test
npm run build
```

Sites のソースにこのリポジトリの内容を反映し、デプロイ用 checkout の .openai/hosting.json に Site の project_id を設定します。ビルド時にクライアントの成果物を Worker に含め、HTML と静的ファイルにもセキュリティヘッダが付くようにします。Worker と .openai の manifest・Drizzle migrations を Sites 用アーカイブとして所有者限定でデプロイします。

`SITES_PROJECT_ID` を設定して `npm run package:sites` を実行すると、上記の構成で `dist/gh-atlas.tar.gz` を生成できます。

## エージェントの Skill・Hook を登録・解除する

マップとPR一覧の右上の「⋯」から「Skill・Hook の登録・解除」を開き、エージェントと登録範囲を選ぶと、手元で実行するコマンドをコピーできます。Sitesを読み取り専用で利用していても、エージェントは手元のGitHub認証と権限で操作します。

`gh skill install` 対応のGitHub CLI、Node.js 22.13以降、認証済みの `gh` を用意します。拡張の初回導入は `gh extension install kazuhideoki/gh-atlas`、導入済みなら `gh extension upgrade gh-atlas` で更新します。

```sh
gh atlas setup --agent codex --scope user
```

エージェントは `codex`、`claude-code`、`antigravity` から選びます。`user` はユーザー全体、`project` は実行したGitリポジトリへの登録です。Codexは `/hooks` でHookを確認して信頼します。個別に導入する例（対象リポジトリ内で実行）:

```sh
gh skill install kazuhideoki/gh-atlas gh-atlas-issues --agent claude-code --scope project
gh atlas hook install --agent claude-code --scope project
```

新しい会話で「この計画を親子Issueに分けて。まずは案だけ」と頼み、案が決まったら登録を依頼します。マップには親子カードと依存の矢印・理由が表示されます。Issue詳細の着手文面を対象リポジトリの会話に貼って送ると、Hook が対象 Issue を In progress に進めます（すでに進行中の場合は現在の状態を維持します）。

解除するときも、登録時と同じ `--agent` と `--scope` を指定します。`project` を指定する場合は対象リポジトリ内で実行します。リポジトリ単位の Codex と Antigravity は `.agents/skills` を共有するため、Skill は両方から解除されます。

```sh
gh atlas uninstall --agent codex --scope user       # Skill と Hook
gh atlas skill uninstall --agent codex --scope user # Skill のみ
gh atlas hook uninstall --agent codex --scope user  # Hook のみ
```

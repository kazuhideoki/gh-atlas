# gh-atlas

GitHub Issue の親子を入れ子のカードで、前提から後続への依存を矢印で表示します。リポジトリを切り替えて Issue マップと PR 一覧を利用できます。

## 使い方

GitHub でログインし、「リポジトリ管理」の「リポジトリを登録」から候補を絞り込んで登録します。`owner/repo` の手入力も使えます。候補はサーバーで最長5分キャッシュされ、ダイアログから再取得できます。追加直後は読み取り専用です。「GitHub の編集を許可」を選ぶと、GitHub の権限に応じて着手、タイトル変更、Close、依存編集、PR の Draft 切り替えや Close を操作できます。ホスト版の PR は GitHub 上でマージします。配置はリポジトリ別に保存されます。登録解除はこのインスタンスの配置とキャッシュを削除します。

## ローカルと着手フック

Node.js 22.13 以降と認証済みの GitHub CLI を用意します。ローカル版は gh のトークン（private repository には `repo` scope）を使い、権限があれば Atlas から PR をマージできます。

```sh
gh extension install kazuhideoki/gh-atlas
gh atlas serve
```

対象 checkout の origin からリポジトリを判定します。`--repo owner/name` も指定できます。ポートは `--port 4311` で変更できます。初回起動時に依存を導入し、次回以降は依存・画面ソースの変更に応じて再構築します。ローカルでの配置はローカル SQLite に保存します。

`gh atlas start 123` で Issue に着手できます。[Hook を登録](#エージェントの-skillhook-を登録解除する)すると、プロンプトの先頭にある `Issue 123`、`#123`、`gh-atlas: owner/name#123` でも着手できます。どちらも Open Issue のステータスが未設定・Backlog・Todo の場合だけ In progress に進めます。In review は維持します。

Issue 詳細では Backlog / Todo / In progress / In review を選択できます。ステータスの変更には対象 Issue の編集権限（GitHub App では Issues: write）が必要です。

## 所有者限定 Sites へのデプロイ

1. 所有者限定 Site に D1 を `DB` として割り当てます。GitHub の Developer settings → GitHub Apps で App を登録し、Homepage URL に Site の URL、Callback URL にその `/callback` を設定します。ユーザー認証は Site のログインボタンから開始します。インストール時の自動認証と Webhook はオフにし、ユーザートークンの有効期限はオンにします。
2. 次の Repository permissions を設定し、利用する各アカウントに **All repositories** でインストールします。組織が所有するリポジトリには、その組織へのインストールも必要です。

   | 権限                     | アクセス       | Atlas での用途                                                               |
   | ------------------------ | -------------- | ---------------------------------------------------------------------------- |
   | Metadata                 | Read           | リポジトリの登録、ID と利用者権限の確認                                      |
   | Issues                   | Read and write | Issue・親子関係の取得、タイトル、本文、コメント、ステータス、依存関係、Close |
   | Pull requests            | Read and write | PR・レビュー・マージ可否の取得、Draft 切り替え、Close                        |
   | Contents                 | Read           | PR のコミット情報（作成元の判定）                                            |
   | Checks / Commit statuses | Read           | head commit の CI 結果の集約                                                 |

   マージ可否は GraphQL の `mergeStateStatus` や `reviewDecision` から取得するため Administration は不要です。ホスト版は Contents の書き込みを要求しません。PR のマージにはこの権限が必要です。[GitHub のマージ API](https://docs.github.com/en/rest/pulls/pulls#merge-a-pull-request)

3. Site の実行時変数に GitHub App の `GITHUB_APP_CLIENT_ID`（Client ID）、`GITHUB_APP_SLUG`（App の公開 URL の末尾）、所有者の数値 ID `GH_ATLAS_OWNER_ID` を設定します。App の Client secret は `GITHUB_APP_CLIENT_SECRET`、base64 で表した32バイトの乱数は `GH_ATLAS_SECRET` として秘密変数に保存します。既存 Site は所有者 ID と暗号鍵を引き継ぎます。
4. 対象 Site のプロジェクト ID を `SITES_PROJECT_ID` に設定し、次のコマンドで公開用アーカイブを作成します。

   ```sh
   npm ci
   npm test
   npm run package:sites
   ```

5. `dist/gh-atlas.tar.gz` を所有者限定 Site にアップロードします。ログイン後、private repository の候補表示・登録・更新、読み取り専用時の編集制限、App の対象外のリポジトリを手入力したときのインストール案内を確認します。

セッションは GitHub のトークン有効期限または7日間の短い方で終了します。期限切れ後は再ログインしてください。「リポジトリ管理」からログアウトすると現在のセッションが無効になります。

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

新しい会話で「この計画を親子Issueに分けて。まずは案だけ」と頼み、案が決まったら登録を依頼します。マップには親子カードと依存の矢印・理由が表示されます。着手するときは Issue 詳細の着手文面を対象リポジトリの会話に貼って送ります。

解除するときも、登録時と同じ `--agent` と `--scope` を指定します。`project` を指定する場合は対象リポジトリ内で実行します。リポジトリ単位の Codex と Antigravity は `.agents/skills` を共有するため、Skill は両方から解除されます。

```sh
gh atlas uninstall --agent codex --scope user       # Skill と Hook
gh atlas skill uninstall --agent codex --scope user # Skill のみ
gh atlas hook uninstall --agent codex --scope user  # Hook のみ
```

## 旧 task-map との互換性

既存の依存理由（`task-map-dependency-notes:v1`）、D1 の `task_map_*` テーブル、ブラウザの `task-map*` 保存キー、更新 API の `X-Task-Map` ヘッダーは引き続き使えます。着手フックは `task-map: owner/repo#番号` も受け付けます。

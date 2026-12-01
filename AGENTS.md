# gh-atlas

## Sites への公開

対象 Site の `SITES_PROJECT_ID` を設定して `npm run package:sites` を実行し、`dist/gh-atlas.tar.gz` をアップロードする。
Sites の汎用パッケージは `dist/.openai/drizzle/` に初期マイグレーションを置くため、既存の D1 への公開時に `table task_map_cache already exists` で失敗する。

# fishing-weather-mcp

東京湾の主要釣りスポット向けの天気・風・波・潮汐情報を提供する MCP サーバーです。  
デフォルトはローカル MCP（`stdio`）で動作し、`--http` オプションまたは `TRANSPORT=http` 環境変数を指定するとリモート MCP（Express + `StreamableHTTPServerTransport`、ステートレス `POST /mcp`）として起動できます。

## 利用している無料 API（API キー不要）

- **天気・風速/突風・風向・気温・降水確率**: [Open-Meteo Weather API](https://open-meteo.com/) (`wind_speed_unit=ms`, `timezone=Asia/Tokyo`)
- **波高・うねり**: [Open-Meteo Marine API](https://open-meteo.com/en/docs/marine-weather-api) (`timezone=Asia/Tokyo`)
- **潮汐・潮名・月齢・満干潮・日の出/日の入り**: [tide736.net API](https://tide736.net/)

## 提供ツール

- `list_fishing_spots`
  - 内蔵されている釣りスポットのプリセット一覧を返します。
- `get_fishing_condition`
  - 指定したスポット（または任意の緯度・経度・都道府県コード・港コード）と日付（省略時は JST の今日）の釣行コンディションを返します。
  - 04:00〜21:00 の3時間おき（`04:00`, `07:00`, `10:00`, `13:00`, `16:00`, `19:00`, `21:00`）の推移、最大風速、最大突風、簡易快適度目安、波高、潮回り、満干潮時刻、日の出/日の入りを JSON で取得できます。
  - 風向は日本語の16方位に変換されます。

## 対応スポット（プリセット）

| ID | 名称 | 緯度 | 経度 | pc | hc |
| :--- | :--- | ---: | ---: | ---: | ---: |
| `wakasu` | 若洲海浜公園 | 35.6203 | 139.8375 | 13 | 3 |
| `toyosu` | 豊洲ぐるり公園 | 35.6433 | 139.7805 | 13 | 3 |
| `harumi` | 晴海 | 35.6495 | 139.7712 | 13 | 3 |
| `kemigawahama` | 検見川浜突堤 | 35.6211 | 140.0338 | 12 | 7 |

## ビルド

```bash
npm install
npm run build
```

## ローカル MCP（stdio / デフォルト）

MCP クライアントの設定例（Claude Desktop など）:

```json
{
  "mcpServers": {
    "fishing-weather": {
      "command": "node",
      "args": ["/path/to/fishing-weather-mcp/dist/index.js"]
    }
  }
}
```

## リモート MCP（Streamable HTTP モード）

`--http` または `TRANSPORT=http` を指定すると HTTP サーバーとして起動します（ポートは `PORT` 環境変数、デフォルト `3000`）。  
リモート公開する場合は、各自で Caddy や Cloudflare Tunnel を使ってリバースプロキシしてください。

```bash
npm run start:http
# または
TRANSPORT=http PORT=3000 node dist/index.js
```

### Docker 起動手順

```bash
# イメージビルド
docker build -t fishing-weather-mcp .

# コンテナ起動（HTTP モード）
docker run -d --name fishing-weather-mcp -p 3000:3000 --restart unless-stopped fishing-weather-mcp

# ヘルスチェック
curl http://localhost:3000/health
```

### Caddy リバースプロキシ設定例

```caddyfile
mcp.example.com {
    reverse_proxy localhost:3000
}
```

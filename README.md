# fishing-weather-mcp

日本語 | [English](README.en.md)

関東（東京・千葉・神奈川・茨城）の主要海釣りスポット向けの天気・風・波・潮汐情報を提供する MCP サーバーです。  
デフォルトはローカル MCP（`stdio`）で動作し、`--http` オプションまたは `TRANSPORT=http` 環境変数を指定するとリモート MCP（Express + `StreamableHTTPServerTransport`、ステートレス `POST /mcp`）として起動できます。

## 利用している無料 API（API キー不要）

- **天気・風速/突風・風向・気温・降水確率・海面気圧**: [Open-Meteo Weather API](https://open-meteo.com/) (`wind_speed_unit=ms`, `timezone=Asia/Tokyo`)
- **波高・うねり・波周期・海面水温**: [Open-Meteo Marine API](https://open-meteo.com/en/docs/marine-weather-api) (`timezone=Asia/Tokyo`)
- **潮汐・潮名・月齢・満干潮・日の出/日の入り**: [tide736.net API](https://tide736.net/)

## 提供ツール

| ツール名 | 主な引数 | 概要 |
| :--- | :--- | :--- |
| `list_fishing_spots` | `area`（任意） | プリセットスポット一覧と利用可能なエリア一覧を返します。`area` で絞り込み可能。 |
| `get_fishing_condition` | `spot` または `lat`+`lon`（必須）, `date`, `pc`, `hc` | 指定日（省略時は JST の今日）の毎時データ（00:00〜23:00）と時間帯別評価・潮汐情報を返します。 |
| `get_fishing_forecast` | `spot` または `lat`+`lon`（必須）, `start_date`, `days` (1〜7), `pc`, `hc` | 複数日（デフォルト 7 日）の日別サマリー予報を返します。 |
| `compare_fishing_spots` | `spots` または `area`（必須）, `date`, `start_hour`, `end_hour`, `include_tide` | 最大 10 箇所を並列比較し、快適度 → 最大風速 → 最大波高 → 最大降水確率の順にランキングします。 |

> `pc` は都道府県コード、`hc` は港コードです（`date` / `start_date` 省略時は JST の今日）。

### 主な取得内容（JSON）

- **天気・風・気圧**
  - 天気・気温（最低/最高）・降水確率
  - 風速・突風・風向（日本語16方位）
  - 海面気圧・3時間変化量・傾向（`急上昇` / `上昇` / `安定` / `下降` / `急低下`）
- **波・水温**
  - 波高・うねり高・波周期・うねり周期
  - 長周期うねり注意フラグ（`swell_warning`、`exposure` に応じて閾値を自動調整）
  - 海面水温（平均・毎時）
- **潮汐・太陽**
  - 潮回り・月齢・満干潮時刻・日の出/日の入り
  - 毎時の潮位・1時間変化量・上げ下げ判定（`tide_cm` / `tide_change_1h_cm` / `tide_state`）※ `get_fishing_condition` のみ
- **評価・分析**
  - 快適度目安（`良好` / `まずまず` / `注意` / `不向き`）
  - 日の出/日の入り連動の5区分評価とベストタイム（`time_windows` / `best_window`）※ `get_fishing_condition` のみ
  - 時間帯指定（`start_hour` / `end_hour`: `0`〜`23`）と比較ランキング ※ `compare_fishing_spots` のみ（`include_tide: true` で潮汐を付与、同一港は重複取得なし）

## 対応スポット（プリセット：全28箇所 / `data/spots.json`）

内蔵プリセットは [data/spots.json](data/spots.json) で管理しています。  
環境変数でカスタムスポットを追加・差し替えできます。

- `SPOTS_FILE`: カスタムスポット JSON ファイルのパス（配列形式、`exposure` / `pc` / `hc` は省略可）
- `SPOTS_MODE`: `merge`（デフォルト：内蔵に追加・同一 `id` は上書き）または `replace`（内蔵を使わず完全差し替え）
- `exposure`: スポットの露出度（`sheltered`: 湾奥 / `moderate`: 湾口・標準［デフォルト］ / `open`: 外洋）。波高・長周期うねり注意の閾値を自動調整します。

```json
[
  {
    "id": "my_secret_pier",
    "name": "マイ堤防",
    "area": "静岡・伊豆",
    "lat": 35.0961,
    "lon": 139.0717,
    "pc": 22,
    "hc": 1
  }
]
```

| エリア | ID | 名称 | 緯度 | 経度 | pc | hc |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: |
| 東京湾奥 | `wakasu` | 若洲海浜公園 | 35.6203 | 139.8375 | 13 | 14 |
| 東京湾奥 | `toyosu` | 豊洲ぐるり公園 | 35.6433 | 139.7805 | 13 | 14 |
| 東京湾奥 | `harumi` | 晴海 | 35.6495 | 139.7712 | 13 | 14 |
| 東京湾奥 | `odaiba` | お台場海浜公園 | 35.6308 | 139.7764 | 13 | 14 |
| 東京湾奥 | `jonanjima` | 城南島海浜公園 | 35.5794 | 139.7849 | 13 | 3 |
| 千葉湾奥・内房 | `kemigawahama` | 検見川浜突堤 | 35.6211 | 140.0338 | 12 | 15 |
| 千葉湾奥・内房 | `ichihara_fishing` | 市原市海づり施設 | 35.5612 | 140.0757 | 12 | 14 |
| 千葉湾奥・内房 | `sodegaura` | 袖ケ浦海浜公園 | 35.4488 | 139.9462 | 12 | 13 |
| 千葉湾奥・内房 | `kisarazu_new` | 木更津新港 | 35.3822 | 139.9143 | 12 | 12 |
| 千葉湾奥・内房 | `tateyama_okinoshima` | 沖ノ島護岸（館山） | 34.9912 | 139.8266 | 12 | 19 |
| 千葉外房 | `choshi_gaikawa` | 銚子外港・黒生港 | 35.7294 | 140.8622 | 12 | 2 |
| 千葉外房 | `iioka` | 飯岡漁港 | 35.6912 | 140.7351 | 12 | 4 |
| 千葉外房 | `ohara` | 大原港 | 35.2528 | 140.3991 | 12 | 5 |
| 千葉外房 | `katsuura` | 勝浦港 | 35.1476 | 140.3125 | 12 | 5 |
| 横浜・川崎 | `higashi_ogishima` | 東扇島西公園 | 35.4959 | 139.7405 | 14 | 1 |
| 横浜・川崎 | `daikoku` | 大黒海づり施設 | 35.4581 | 139.6808 | 14 | 2 |
| 横浜・川崎 | `honmoku` | 本牧海づり施設 | 35.4293 | 139.6694 | 14 | 4 |
| 横浜・川崎 | `isogo` | 磯子海づり施設 | 35.3917 | 139.6392 | 14 | 5 |
| 三浦・東京湾口 | `umikaze` | うみかぜ公園 | 35.2747 | 139.6838 | 14 | 7 |
| 三浦・東京湾口 | `kurihama` | 久里浜港・ペリー公園周辺 | 35.2266 | 139.7131 | 14 | 10 |
| 三浦・東京湾口 | `jogashima` | 城ヶ島 | 35.1342 | 139.6197 | 14 | 13 |
| 相模湾 | `enoshima` | 江の島・湘南大堤防 | 35.2974 | 139.4832 | 14 | 19 |
| 相模湾 | `hiratsuka_surf` | 平塚新港・湘南サーフ | 35.3125 | 139.3547 | 14 | 19 |
| 相模湾 | `odawara_enoura` | 江之浦港・米神堤防 | 35.1977 | 139.1394 | 14 | 20 |
| 茨城 | `hasaki` | 波崎新港 | 35.7495 | 140.8226 | 12 | 2 |
| 茨城 | `kashima` | 鹿島港魚釣園 | 35.9325 | 140.6869 | 8 | 4 |
| 茨城 | `oarai` | 大洗港 | 36.3087 | 140.5767 | 8 | 5 |
| 茨城 | `nakaminato` | 那珂湊港 | 36.3367 | 140.5912 | 8 | 3 |

## ローカル MCP（stdio / デフォルト）

### `npx` を使う場合（ビルド不要）

```json
{
  "mcpServers": {
    "fishing-weather": {
      "command": "npx",
      "args": ["-y", "github:sfko/fishing-weather-mcp"]
    }
  }
}
```

### ローカルにクローンして実行する場合

```bash
git clone https://github.com/sfko/fishing-weather-mcp.git
cd fishing-weather-mcp
npm install
npm run build
```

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

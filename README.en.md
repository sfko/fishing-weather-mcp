# fishing-weather-mcp

[日本語](README.md) | English

An MCP server that provides weather, wind, wave, sea surface temperature, and tide conditions for major saltwater fishing spots in the Kanto region of Japan (Tokyo, Chiba, Kanagawa, and Ibaraki).  
It runs as a local MCP server (`stdio`) by default, and can also run as a remote MCP server (Express + `StreamableHTTPServerTransport`, stateless `POST /mcp`) when started with `--http` or `TRANSPORT=http`.

## Free APIs Used (No API Key Required)

- **Weather, wind speed/gusts, wind direction, temperature, precipitation probability, sea-level pressure**: [Open-Meteo Weather API](https://open-meteo.com/) (`wind_speed_unit=ms`, `timezone=Asia/Tokyo`)
- **Wave height, swell, wave period, sea surface temperature**: [Open-Meteo Marine API](https://open-meteo.com/en/docs/marine-weather-api) (`timezone=Asia/Tokyo`)
- **Tides, tide name, moon age, high/low tides, sunrise/sunset**: [tide736.net API](https://tide736.net/)

## Available Tools

| Tool | Main Arguments | Overview |
| :--- | :--- | :--- |
| `list_fishing_spots` | `area` (optional) | Returns built-in presets and available areas. Pass an exact Japanese area name in `area` to filter. |
| `get_fishing_condition` | `spot` or `lat`+`lon` (required), `date`, `pc`, `hc` | Returns hourly data (00:00–23:00), time-window analysis, and tide info for a date (defaults to today in JST). |
| `get_fishing_forecast` | `spot` or `lat`+`lon` (required), `start_date`, `days` (1–7), `pc`, `hc` | Returns a multi-day daily summary forecast (default 7 days). |
| `compare_fishing_spots` | `spots` or `area` (required), `date`, `start_hour`, `end_hour`, `include_tide` | Compares up to 10 spots in parallel, ranked by comfort level → max wind speed → max wave height → max precip probability. |

> `pc` is the prefecture code and `hc` is the harbor code (`date` / `start_date` default to today in JST).

### Returned Data (JSON)

- **Weather, Wind & Pressure**
  - Weather, min/max temperature, precipitation probability
  - Wind speed, wind gusts, wind direction (16-point Japanese compass)
  - Sea-level pressure, 3h change, and trend
- **Waves & Sea Surface Temperature**
  - Wave height, swell height, wave period, swell period
  - Long-period swell warning flag (`swell_warning`, thresholds adjusted by `exposure`)
  - Sea surface temperature (average and hourly)
- **Tides & Sun**
  - Tide name, moon age, high/low tide times, sunrise/sunset
  - Hourly tide level, 1h change, and state (`tide_cm` / `tide_change_1h_cm` / `tide_state`) — `get_fishing_condition` only
- **Analysis & Ranking**
  - Comfort rating (4 levels)
  - Sunrise/sunset-aligned 5-window analysis and best window (`time_windows` / `best_window`) — `get_fishing_condition` only
  - Hour-range filter (`start_hour` / `end_hour`: `0`–`23`) and ranking — `compare_fishing_spots` only (`include_tide: true` adds tide info, deduplicated per harbor)

## Built-in Fishing Spots (28 Presets / `data/spots.json`)

Built-in presets are stored in [data/spots.json](data/spots.json).  
You can add or replace spots using environment variables:

- `SPOTS_FILE`: Path to a custom spots JSON file (array format; `exposure` / `pc` / `hc` are optional)
- `SPOTS_MODE`: `merge` (default: add to built-ins, overriding matching `id`s) or `replace` (use only the custom file)
- `exposure`: Spot exposure (`sheltered`: inner bay / `moderate`: standard [default] / `open`: open ocean). Automatically adjusts wave-height and long-period swell warning thresholds.

```json
[
  {
    "id": "my_secret_pier",
    "name": "My Pier",
    "area": "Shizuoka / Izu",
    "lat": 35.0961,
    "lon": 139.0717,
    "pc": 22,
    "hc": 1
  }
]
```

| Area | ID | Name | Lat | Lon | pc | hc |
| :--- | :--- | :--- | ---: | ---: | ---: | ---: |
| 東京湾奥 (Inner Tokyo Bay) | `wakasu` | 若洲海浜公園 (Wakasu Seaside Park) | 35.6203 | 139.8375 | 13 | 14 |
| 東京湾奥 (Inner Tokyo Bay) | `toyosu` | 豊洲ぐるり公園 (Toyosu Gururi Park) | 35.6433 | 139.7805 | 13 | 14 |
| 東京湾奥 (Inner Tokyo Bay) | `harumi` | 晴海 (Harumi) | 35.6495 | 139.7712 | 13 | 14 |
| 東京湾奥 (Inner Tokyo Bay) | `odaiba` | お台場海浜公園 (Odaiba Marine Park) | 35.6308 | 139.7764 | 13 | 14 |
| 東京湾奥 (Inner Tokyo Bay) | `jonanjima` | 城南島海浜公園 (Jonanjima Seaside Park) | 35.5794 | 139.7849 | 13 | 3 |
| 千葉湾奥・内房 (Chiba Inner Bay / Uchibo) | `kemigawahama` | 検見川浜突堤 (Kemigawahama Jetty) | 35.6211 | 140.0338 | 12 | 15 |
| 千葉湾奥・内房 (Chiba Inner Bay / Uchibo) | `ichihara_fishing` | 市原市海づり施設 (Ichihara Fishing Pier) | 35.5612 | 140.0757 | 12 | 14 |
| 千葉湾奥・内房 (Chiba Inner Bay / Uchibo) | `sodegaura` | 袖ケ浦海浜公園 (Sodegaura Seaside Park) | 35.4488 | 139.9462 | 12 | 13 |
| 千葉湾奥・内房 (Chiba Inner Bay / Uchibo) | `kisarazu_new` | 木更津新港 (Kisarazu New Port) | 35.3822 | 139.9143 | 12 | 12 |
| 千葉湾奥・内房 (Chiba Inner Bay / Uchibo) | `tateyama_okinoshima` | 沖ノ島護岸（館山） (Okinoshima Seawall, Tateyama) | 34.9912 | 139.8266 | 12 | 19 |
| 千葉外房 (Chiba Sotobo) | `choshi_gaikawa` | 銚子外港・黒生港 (Choshi Outer Port / Kurohae Port) | 35.7294 | 140.8622 | 12 | 2 |
| 千葉外房 (Chiba Sotobo) | `iioka` | 飯岡漁港 (Iioka Fishing Port) | 35.6912 | 140.7351 | 12 | 4 |
| 千葉外房 (Chiba Sotobo) | `ohara` | 大原港 (Ohara Port) | 35.2528 | 140.3991 | 12 | 5 |
| 千葉外房 (Chiba Sotobo) | `katsuura` | 勝浦港 (Katsuura Port) | 35.1476 | 140.3125 | 12 | 5 |
| 横浜・川崎 (Yokohama / Kawasaki) | `higashi_ogishima` | 東扇島西公園 (Higashi-Ogishima West Park) | 35.4959 | 139.7405 | 14 | 1 |
| 横浜・川崎 (Yokohama / Kawasaki) | `daikoku` | 大黒海づり施設 (Daikoku Fishing Pier) | 35.4581 | 139.6808 | 14 | 2 |
| 横浜・川崎 (Yokohama / Kawasaki) | `honmoku` | 本牧海づり施設 (Honmoku Fishing Pier) | 35.4293 | 139.6694 | 14 | 4 |
| 横浜・川崎 (Yokohama / Kawasaki) | `isogo` | 磯子海づり施設 (Isogo Fishing Pier) | 35.3917 | 139.6392 | 14 | 5 |
| 三浦・東京湾口 (Miura / Mouth of Tokyo Bay) | `umikaze` | うみかぜ公園 (Umikaze Park) | 35.2747 | 139.6838 | 14 | 7 |
| 三浦・東京湾口 (Miura / Mouth of Tokyo Bay) | `kurihama` | 久里浜港・ペリー公園周辺 (Kurihama Port / Perry Park) | 35.2266 | 139.7131 | 14 | 10 |
| 三浦・東京湾口 (Miura / Mouth of Tokyo Bay) | `jogashima` | 城ヶ島 (Jogashima) | 35.1342 | 139.6197 | 14 | 13 |
| 相模湾 (Sagami Bay) | `enoshima` | 江の島・湘南大堤防 (Enoshima / Shonan Breakwater) | 35.2974 | 139.4832 | 14 | 19 |
| 相模湾 (Sagami Bay) | `hiratsuka_surf` | 平塚新港・湘南サーフ (Hiratsuka New Port / Shonan Surf) | 35.3125 | 139.3547 | 14 | 19 |
| 相模湾 (Sagami Bay) | `odawara_enoura` | 江之浦港・米神堤防 (Enoura Port / Komegami Breakwater) | 35.1977 | 139.1394 | 14 | 20 |
| 茨城 (Ibaraki) | `hasaki` | 波崎新港 (Hasaki New Port) | 35.7495 | 140.8226 | 12 | 2 |
| 茨城 (Ibaraki) | `kashima` | 鹿島港魚釣園 (Kashima Port Fishing Park) | 35.9325 | 140.6869 | 8 | 4 |
| 茨城 (Ibaraki) | `oarai` | 大洗港 (Oarai Port) | 36.3087 | 140.5767 | 8 | 5 |
| 茨城 (Ibaraki) | `nakaminato` | 那珂湊港 (Nakaminato Port) | 36.3367 | 140.5912 | 8 | 3 |

## Local MCP (stdio / default)

### Using `npx` (no manual build required)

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

### Running from a local clone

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

## Remote MCP (Streamable HTTP mode)

Pass `--http` or set `TRANSPORT=http` to start the HTTP server (listening on `PORT`, default `3000`).  
To expose it remotely, put it behind your own reverse proxy such as Caddy or Cloudflare Tunnel.

```bash
npm run start:http
# or
TRANSPORT=http PORT=3000 node dist/index.js
```

### Docker

```bash
# Build image
docker build -t fishing-weather-mcp .

# Run container (HTTP mode)
docker run -d --name fishing-weather-mcp -p 3000:3000 --restart unless-stopped fishing-weather-mcp

# Health check
curl http://localhost:3000/health
```

### Caddy Reverse Proxy Example

```caddyfile
mcp.example.com {
    reverse_proxy localhost:3000
}
```

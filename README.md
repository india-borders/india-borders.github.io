# Borders

**India's Assembly and Lok Sabha seats on the maps drawn before and after the 2008 delimitation, with election results since 1977.**

### [Open the website: india-borders.github.io](https://india-borders.github.io/)

[![Maharashtra on the 2008 map, coloured by the winners of the 2024 Assembly election](docs/preview.png)](https://india-borders.github.io/#st=27&l=ac&cl=mh_ae2024)

Delimitation is the redrawing of the seats that elect India's legislatures. In most states the seats drawn in the 1970s were replaced in 2008. Borders shows both maps, so you can see where the lines moved and who won on each side of the change. It is free, needs no account, and works on a phone or a computer.

## What you can see

- **Two maps of the same place.** Switch between the 1976 and the 2008 map, lay one over the other, or swipe between them. States redrawn at other times have their own maps, such as Assam (2023) and Jammu & Kashmir (2022).
- **Election results.** Assembly and Lok Sabha elections since 1977, each on the map it was held on, coloured by party or by alliance, plus 1,941 by-elections.
- **Every seat in detail.** Click a seat for its results, its reservation (SC or ST), and where its people went when the map changed.
- **City and town wards.** 3,126 ward maps for 2,994 cities and towns; 2,185 of these places are coloured by council election winners.
- **Districts.** The districts of 2001 and those of today.
- **Tools.** Search, find my location, a ruler, a picture of the map to save, and satellite and terrain views.

## Try these

| Link | Shows |
|---|---|
| [All of India](https://india-borders.github.io/) | The starting page: choose a state |
| [Maharashtra, both maps](https://india-borders.github.io/#st=27&m=both&l=pc) | Lok Sabha seats of 1976 (dashed) under those of 2008 |
| [Maharashtra, 2024](https://india-borders.github.io/#st=27&l=ac&cl=mh_ae2024) | The 2024 Assembly election |
| [Baramati](https://india-borders.github.io/#st=27&s=2008.pc.35) | One Lok Sabha seat, its results and its older seats |
| [Delhi's wards](https://india-borders.github.io/#st=07&w=del_2022&wc=2022) | The 2022 council election, ward by ward |

The address in your browser changes as you move around the website, so copying it shares exactly what you see.

## Good to know

- The outlines are for reading and comparing. They are not a legal record: the legal description of a seat is the text of its Delimitation Order. Lines on the older maps are less exact than those on the 2008 map.
- Borders is an independent project. It is not run or endorsed by the Election Commission of India or any government body or party.
- The website sets no cookies and does no tracking. Your display settings stay in your own browser, and your location is used only if you press "Find me". Maps, fonts and some files load from the outside services credited below.

## Found a mistake?

Please [open an issue](https://github.com/india-borders/india-borders.github.io/issues) with the state, the seat or town, what looks wrong and, if you can, a link to an official source. Copy the address from your browser too, so the same view can be opened.

## What is in this repository

The finished website: static files, with no server or database behind them.

| Path | Holds |
|---|---|
| `index.html`, `css/`, `js/` | The page and its code (plain JavaScript modules, no build step) |
| `config.json` | The states, their maps and the display settings |
| `data/<state>/` | One folder per state, named by its Census code (`27` is Maharashtra, `IN` is all of India) |
| `data/<state>/boundaries/` | Outlines of seats and districts (GeoJSON) |
| `data/<state>/results/` | Election results (JSON) |
| `data/<state>/wards/` | Ward maps of cities and towns, with council winners |
| `vendor/` | Libraries, with their versions and licences in `vendor/README.txt` |

These files are generated, and every update replaces all of them in a single commit. Changes made here would be overwritten, so please send corrections as an issue, not a pull request.

### Run it on your own computer

You need Git and Python 3. The download holds about 290 MB of files.

```
git clone --depth 1 https://github.com/india-borders/india-borders.github.io.git
cd india-borders.github.io
python -m http.server 8000
```

Then open <http://localhost:8000>. An internet connection is still needed for the background map and some files.

## Credits

**Seats and results**
- [Election Commission of India](https://www.eci.gov.in/): Delimitation Orders, statistical reports and results
- [DataMeet](https://github.com/datameet/maps): seat, district and ward outlines (CC BY 4.0)
- [india-geodata](https://yashveeeeeer.github.io/india-geodata/): older seat outlines (CC BY 4.0)
- [Hindustan Times Labs](https://github.com/HindustanTimesLabs/shapefiles): seat outlines (MIT)
- [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors: places used to position lines (ODbL)
- State Election Commissions, municipal bodies and state mapping agencies: ward maps, council results and some seat outlines

**Background maps**
- [OpenFreeMap](https://openfreemap.org/), © [OpenMapTiles](https://openmaptiles.org/), data from [OpenStreetMap](https://www.openstreetmap.org/copyright)
- Satellite and terrain: Esri, Maxar, Earthstar Geographics

**Software**
- [MapLibre GL JS](https://maplibre.org/) (BSD-3-Clause), [deck.gl](https://deck.gl/) (MIT), [h3-js](https://github.com/uber/h3-js) (Apache-2.0)
- Hosted on [GitHub Pages](https://pages.github.com/) and [jsDelivr](https://www.jsdelivr.com/); fonts from [Google Fonts](https://fonts.google.com/)

## Reuse

The sources and libraries above keep their own licences. No licence has been set for the rest of this repository. If you would like to use the maps or the data in your own work, please ask by [opening an issue](https://github.com/india-borders/india-borders.github.io/issues).

You are welcome to link to the website, or to any view of it.

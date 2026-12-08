"""
Как са получени данните в public/data (пуска се веднъж, нужен е интернет).

1. Населени места и автогари: OpenStreetMap през Overpass API.
2. Области: за всяко населено място се определя областта (admin_level=4).
3. Линии: всички автобусни линии (route=bus) в България от OpenStreetMap с трасетата и спирките им.
   Ако спирките не вървят напред по трасето (непълни данни в OSM), трасето се прокарва по пътя
   през истинските спирки (OSRM).
4. Междуградските линии около Поморие са по обществените поръчки на Община Поморие (TED):
   трасе по пътя между официалните крайни точки, спирки от OpenStreetMap.

Данни: © сътрудниците на OpenStreetMap, лиценз ODbL.
Няма измислени линии. Разписанията не са публични, затова приложението работи само на живо.
"""
import json, math, time, urllib.request, urllib.parse

UA = {"User-Agent": "kade-e-reysat/1.0 (school project)"}
OVERPASS = "https://overpass-api.de/api/interpreter"


def overpass(q, tries=6):
    for i in range(tries):
        try:
            req = urllib.request.Request(OVERPASS, data=urllib.parse.urlencode({"data": q}).encode(), headers=UA)
            return json.load(urllib.request.urlopen(req, timeout=180))
        except Exception:
            time.sleep(10 * (i + 1))
    raise RuntimeError("Overpass не отговаря")


def main():
    bg = 'area["ISO3166-1"="BG"][admin_level=2]->.bg;'
    places = overpass(f'[out:json][timeout:120];{bg}node["place"~"^(city|town|village)$"](area.bg);out body;')["elements"]
    obl = overpass(f'[out:json][timeout:170];{bg}rel(area.bg)["admin_level"="4"]["boundary"="administrative"];'
                   'foreach->.r(.r out tags; .r map_to_area->.a; node(area.a)["place"~"^(city|town|village)$"]; out ids;);')["elements"]
    stations = overpass(f'[out:json][timeout:60];{bg}nwr["amenity"="bus_station"](area.bg);out center tags;')["elements"]
    cur, omap = None, {}
    for x in obl:
        if x["type"] == "relation":
            cur = x["tags"].get("name")
        else:
            omap[x["id"]] = cur
    S = []
    for x in places:
        t = x["tags"]
        name = t.get("name:bg") or t.get("name")
        if not name:
            continue
        pop = t.get("population", "").replace(" ", "").replace(",", "")
        S.append({"id": x["id"], "n": name, "t": {"city": "гр.", "town": "гр.", "village": "с."}[t["place"]], "k": t["place"],
                  "lat": round(x["lat"], 5), "lon": round(x["lon"], 5), "o": omap.get(x["id"]), "p": int(pop) if pop.isdigit() else None, "e": t.get("ekatte")})
    json.dump(S, open("public/data/settlements.json", "w"), ensure_ascii=False, separators=(",", ":"))
    st = [{"id": x["id"], "n": x["tags"].get("name") or "Автогара", "lat": round(x.get("lat") or x["center"]["lat"], 5), "lon": round(x.get("lon") or x["center"]["lon"], 5)} for x in stations]
    json.dump(st, open("public/data/stations.json", "w"), ensure_ascii=False, separators=(",", ":"))
    print(len(S), "населени места,", len(st), "автогари")
    # Линиите: Overpass заявка rel["route"="bus"](area.bg); out geom; и имената на спирките с node(r); out tags;
    # (вижте описанието най-горе).


if __name__ == "__main__":
    main()

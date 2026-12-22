"""Public RTVE results for the 2026 draw. No ticket or user data."""
import concurrent.futures as cf
import json, re, time, subprocess
from datetime import datetime, timezone
from pathlib import Path
from urllib.request import Request, urlopen
from bs4 import BeautifulSoup

ROOT = "https://www.rtve.es/loterias/loteria-navidad/"
OUT = Path("feed/directo.json")
END = datetime(2026, 12, 22, 14, 30, tzinfo=timezone.utc).timestamp()
START = END - 6.5*3600
GROUPS = [(1,1,1),(2,2,1),(3,3,1),(4,4,2),(5,6,8)]
MINIMUM = [4000000,1250000,500000,200000,200000]+[60000]*8

def require(ok, msg):
    if not ok:
        raise ValueError(msg)

def page(offset):
    path = "" if offset is None else f"Loteria_{offset:05d}.shtml"
    url = ROOT + path + "?actualizacion=" + str(int(time.time()//90))
    req = Request(url, headers={"Accept":"text/html","Cache-Control":"no-cache","User-Agent":"Navidad2026/1.0 (+https://github.com/Askra22/loteria_2025)"})
    with urlopen(req, timeout=12) as res:
        require(res.url.startswith(ROOT), "unexpected redirect")
        age = int(res.headers.get("Age","0"))
        html = res.read(4000000).decode("utf-8", "replace")
    soup = BeautifulSoup(html, "html.parser")
    title = soup.title.get_text(" ",strip=True) if soup.title else ""
    years = set(re.findall(r"\b20\d\d\b", title))
    require("Navidad" in title and (years == {"2026"} or (offset is not None and not years)), title[:120])
    if offset is None:
        panel = soup.select_one("ol#viewLoteria2026")
        require(panel is not None,"missing 2026 panel")
        majors = {}
        for group, first, count in GROUPS:
            item = panel.select_one(f"li.p{group}")
            if not item:
                continue
            values = [re.sub(r"[\s.]","",s.get_text(strip=True)) for s in item.select("span")]
            nums = [x for x in values if re.fullmatch(r"[0-9]{1,5}",x)]
            require(len(nums)<=count,"too many major prizes")
            for i,num in enumerate(nums):
                majors["numero"+str(first+i)] = int(num)
        return majors,age
    table = soup.select_one("table#millares")
    require(table is not None, f"missing table {offset}")
    result = {}
    for row in table.select("tr"):
        cells = row.find_all("td",recursive=False)
        n,p = row.select_one(".n"),row.select_one(".p")
        if not (n and p):
            if len(cells)!=3:
                continue
            n,p = cells[0],cells[2]
        num = re.sub(r"[.\s]","",n.get_text(strip=True))
        if not num.isdigit():
            continue
        amount = re.sub(r"[.\s€]","",p.get_text(strip=True))
        require(offset <= int(num) < offset+5000 and amount.isdigit() and int(amount)>0, f"invalid row {offset} {num} {amount[:20]}")
        key = str(int(num))
        require(result.get(key,int(amount))==int(amount),"duplicate")
        result[key] = int(amount)
    return result,age

def collect():
    with cf.ThreadPoolExecutor(max_workers=4) as pool:
        parts = list(pool.map(page,[None,*range(0,100000,5000)]))
    majors = parts[0][0]
    prizes = {k:v for part,_ in parts[1:] for k,v in part.items()}
    require(prizes and sum(prizes.values())<=14000000,"invalid prize fund")
    require(len(set(majors.values()))==len(majors),"duplicate major")
    # RTVE publishes the main panel and range tables asynchronously.
    # Preserve the advertised minimum, never add it twice to a listed total.
    pending = []
    for key,n in majors.items():
        minimum = MINIMUM[int(key[6:])-1]
        if prizes.get(str(n),0) < minimum:
            pending.append(n)
            prizes[str(n)] = minimum
    require(sum(prizes.values())<=14000000,"invalid adjusted fund")
    age = max(a for _,a in parts)
    print("ranges=20 entries=",len(prizes),"majors=",majors,"maxAge=",age,flush=True)
    old = json.loads(OUT.read_text()) if OUT.exists() else {}
    require(all(prizes.get(k,0)>=v for k,v in old.get("prizes",{}).items()),"incomplete range, keeping previous")
    require(all(majors.get(k)==v for k,v in old.get("majors",{}).items()),"summary regression")
    if prizes==old.get("prizes") and majors==old.get("majors") and pending==old.get("pending"):
        return
    OUT.write_text(json.dumps(dict(year=2026,status=1,timestamp=int(time.time()),maxAge=age,pending=pending,majors=majors,prizes=prizes),sort_keys=True,indent=1)+"\n")
    subprocess.run(["git","add","directo.json"],cwd="feed",check=True)
    subprocess.run(["git","commit","-m","Actualizar premios públicos de RTVE"],cwd="feed",check=True)

if __name__=="__main__":
    while START<=time.time()<END:
        start=time.time()
        try:
            collect()
        except Exception as e:
            print("No se publica:",str(e)[:200],flush=True)
        subprocess.run(["git","push","origin","HEAD:resultados-2026"],cwd="feed",timeout=30)
        time.sleep(max(5,90-(time.time()-start)))

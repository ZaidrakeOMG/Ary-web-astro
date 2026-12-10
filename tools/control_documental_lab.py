"""Laboratorio local ARY. SOLO documentos de prueba; no es backend de producción."""
import hashlib
import hmac
import json
import os
import re
import secrets
import sqlite3
import subprocess
import tempfile
import unicodedata
import uuid
from datetime import date, datetime, timezone
from pathlib import Path
from threading import Lock

from flask import Flask, abort, jsonify, redirect, request, send_file, send_from_directory, session

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
DATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home()))) / "ARY-Lab-Documentos"
DATA.mkdir(parents=True, exist_ok=True)
DB = DATA / "laboratorio.sqlite3"
app = Flask(__name__)
app.secret_key = secrets.token_bytes(32)
app.config.update(MAX_CONTENT_LENGTH=27*1024*1024, SESSION_COOKIE_HTTPONLY=True,
                  SESSION_COOKIE_SAMESITE="Strict")
TOKEN = secrets.token_urlsafe(18)
ORIGIN = "http://127.0.0.1:8765"
BASE = "/api/control-documental"
STATIONS = dict(zip(["ary-i","ary-ii","ary-iii","ary-iv","ary-v","ary-vi","apache"],
                    ["ARY I","ARY II","ARY III","ARY IV","ARY V","ARY VI","Servicio Apache"]))
MONTHS = ["Enero","Febrero","Marzo","Abril","Mayo","Junio","Julio","Agosto","Septiembre","Octubre","Noviembre","Diciembre"]
SCAN_LOCK = Lock()

def conn():
    c = sqlite3.connect(DB, timeout=15)
    c.row_factory = sqlite3.Row
    return c

with conn() as c:
    c.executescript("""
    CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, request_id TEXT UNIQUE,
        digest TEXT NOT NULL, client_key TEXT NOT NULL, station TEXT NOT NULL,
        day TEXT NOT NULL, folio_key TEXT NOT NULL, body TEXT NOT NULL,
        UNIQUE(station,day,folio_key));
    CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, body TEXT NOT NULL);
    """)

def norm(s):
    return " ".join(unicodedata.normalize("NFKC",s).casefold().split())

def day(s):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}",s): abort(400)
    try: return date.fromisoformat(s).isoformat()
    except ValueError: abort(400)

def field(name, length, required=True):
    v=request.form.get(name,"").strip()
    if len(v)>length or (required and not v): abort(400)
    return v

def event(c,action,doc):
    c.execute("INSERT INTO audit(body) VALUES (?)",(json.dumps(dict(
        created_at=datetime.now(timezone.utc).isoformat(),user="Operador laboratorio",
        action=action,folio=doc["folio"],client=doc["client"],station=doc["station"])),))

@app.before_request
def access():
    if request.host!="127.0.0.1:8765" or request.remote_addr!="127.0.0.1": abort(403)
    if request.method=="POST" and request.headers.get("Origin")!=ORIGIN: abort(403)
    if request.path=="/login": return
    if not session.get("ok"):
        if request.path.startswith(BASE): abort(401)
        return redirect("/login")
    if request.method=="POST" and not hmac.compare_digest(request.headers.get("X-CSRF-Token",""),session["csrf"]):
        abort(403)

@app.after_request
def headers(r):
    r.headers["Cache-Control"]="no-store"
    r.headers["X-Content-Type-Options"]="nosniff"
    r.headers["X-Frame-Options"]="DENY"
    r.headers["Referrer-Policy"]="no-referrer"
    return r

@app.route("/login", methods=["GET","POST"])
def login():
    if request.method=="POST":
        if not hmac.compare_digest(request.form.get("token",""),TOKEN): abort(403)
        session.clear()
        session.update(ok=True,csrf=secrets.token_urlsafe(32))
        return redirect("/interno/vales/")
    return """<!doctype html><html lang="es"><meta charset="utf-8"><title>ARY laboratorio</title>
    <h1>ARY · Laboratorio local</h1><p>Solo archivos de prueba. No conectado a Supabase.</p>
    <form method="post"><label>Código mostrado en consola <input name="token" type="password" required></label>
    <button>Entrar</button></form></html>"""

@app.get("/")
def home(): return redirect("/interno/vales/")

@app.get("/interno/vales/")
def module(): return send_from_directory(DIST/"interno"/"vales","index.html")

@app.get("/_astro/<path:name>")
def assets(name): return send_from_directory(DIST/"_astro",name)

@app.get(BASE+"/session")
def who(): return jsonify(authorized=True,csrf=session["csrf"],local_scan=os.name=="nt")

def all_docs(c):
    return [json.loads(r["body"]) for r in c.execute("SELECT body FROM records ORDER BY day DESC,id")]

def page(items):
    try: offset=int(request.args.get("cursor","0"))
    except ValueError: abort(400)
    if offset<0 or offset>10000: abort(400)
    return jsonify(items=items[offset:offset+50],next_cursor=str(offset+50) if offset+50<len(items) else None)

def filters(items,audit=False):
    lo=request.args.get("from","");hi=request.args.get("to","")
    if lo: day(lo)
    if hi: day(hi)
    if lo and hi and lo>hi: abort(400)
    def match(d):
        dt=d["created_at"][:10] if audit else d["date"]
        return ((not lo or dt>=lo) and (not hi or dt<=hi)
                and norm(request.args.get("folio","")) in norm(d["folio"])
                and norm(request.args.get("client","")) in norm(d["client"])
                and (not request.args.get("station") or request.args["station"]==d["station"]))
    return [d for d in items if match(d)]

@app.get(BASE+"/documents")
def documents():
    with conn() as c: return page(filters(all_docs(c)))

@app.post(BASE+"/documents")
def register():
    client=field("client",160); station=field("station",30); dt=day(field("date",10))
    folio=field("folio",100); voucher=field("voucher",100,False); rid=field("request_id",36)
    try: rid=str(uuid.UUID(rid))
    except ValueError: abort(400)
    if station not in STATIONS: abort(400)
    uploads=request.files.getlist("files")
    if not 1<=len(uploads)<=10: abort(400)
    payload=[]; total=0
    for f in uploads:
        raw=f.read(); total+=len(raw)
        if not raw or total>25*1024*1024: abort(413)
        if raw.startswith(b"%PDF-"): ext="pdf"
        elif raw.startswith(b"\xff\xd8\xff"): ext="jpg"
        elif raw.startswith(b"\x89PNG\r\n\x1a\n"): ext="png"
        else: abort(400)
        name=(f.filename or "documento").replace("\\","/").rsplit("/",1)[-1][:180]
        payload.append((raw,ext,name,hashlib.sha256(raw).hexdigest()))
    digest=hashlib.sha256(json.dumps([client,station,dt,folio,voucher,[(p[1],p[2],p[3]) for p in payload]],ensure_ascii=False).encode()).hexdigest()
    written=[]
    try:
        with conn() as c:
            c.execute("BEGIN IMMEDIATE")
            old=c.execute("SELECT id,digest FROM records WHERE request_id=?",(rid,)).fetchone()
            if old:
                if old["digest"]!=digest: abort(409)
                return jsonify(id=old["id"],committed=True)
            if c.execute("SELECT 1 FROM records WHERE station=? AND day=? AND folio_key=?",(station,dt,norm(folio))).fetchone(): abort(409)
            if c.execute("SELECT count(*) FROM records").fetchone()[0]>=1000: abort(413)
            ck=hashlib.sha256(norm(client).encode()).hexdigest()
            identifier=str(uuid.uuid4())
            previous=c.execute("SELECT body FROM records WHERE client_key=? LIMIT 1",(ck,)).fetchone()
            if previous: client=json.loads(previous["body"])["client"]
            folder=DATA/"clientes"/ck/dt[:4]/dt[5:7]/station/dt/identifier
            folder.mkdir(parents=True,exist_ok=False)
            doc=dict(id=identifier,client=client,station=station,date=dt,folio=folio,voucher=voucher,files=[])
            for raw,ext,name,sha in payload:
                fid=str(uuid.uuid4()); p=folder/(fid+"."+ext)
                written.append(p)
                with p.open("xb") as out: out.write(raw)
                doc["files"].append(dict(id=fid,name=name,ext=ext,sha256=sha))
            c.execute("INSERT INTO records VALUES (?,?,?,?,?,?,?,?)",(identifier,rid,digest,ck,station,dt,norm(folio),json.dumps(doc)))
            event(c,"Registro",doc)
        return jsonify(id=identifier,committed=True)
    except BaseException:
        for p in written: p.unlink(missing_ok=True)
        raise

@app.get(BASE+"/folders")
def folders():
    path=request.args.getlist("path")
    if len(path)>5: abort(400)
    groups={}
    with conn() as c:
        for d in all_docs(c):
            dt=d["date"]; keys=[hashlib.sha256(norm(d["client"]).encode()).hexdigest(),dt[:4],dt[5:7],d["station"],dt]
            if keys[:len(path)]!=path: continue
            if len(path)==5:
                groups[d["id"]]=dict(key=d["id"],label="Folio "+d["folio"],count=1,document=d)
            else:
                depth=len(path);key=keys[depth]
                labels=[d["client"],dt[:4],MONTHS[int(dt[5:7])-1],STATIONS[d["station"]],dt]
                group=groups.setdefault(key,dict(key=key,label=labels[depth],count=0))
                group["count"]+=1
    return page(sorted(groups.values(),key=lambda g:norm(g["label"])))

@app.get(BASE+"/documents/<identifier>/files/<fid>")
def file(identifier,fid):
    with conn() as c:
        row=c.execute("SELECT client_key,body FROM records WHERE id=?",(identifier,)).fetchone()
        if not row: abort(404)
        doc=json.loads(row["body"]); f=next((f for f in doc["files"] if f["id"]==fid),None)
        if not f: abort(404)
        dt=doc["date"];p=DATA/"clientes"/row["client_key"]/dt[:4]/dt[5:7]/doc["station"]/dt/identifier/(fid+"."+f["ext"])
        if not p.is_file(): abort(404)
        event(c,"Consulta/descarga",doc)
    return send_file(p,as_attachment=True,download_name=f["name"],mimetype="application/octet-stream")

@app.get(BASE+"/audit")
def audit():
    with conn() as c:
        return page(filters([json.loads(r["body"]) for r in c.execute("SELECT body FROM audit ORDER BY id DESC")],True))

@app.post(BASE+"/scan")
def scan():
    if os.name!="nt": abort(501)
    if not SCAN_LOCK.acquire(blocking=False): abort(409)
    try:
        with tempfile.TemporaryDirectory() as temp:
            target=Path(temp)/"scan.jpg"
            env=dict(os.environ,ARY_SCAN_TARGET=str(target))
            ps=r"""$ErrorActionPreference='Stop'
$d=New-Object -ComObject WIA.CommonDialog
$i=$d.ShowAcquireImage(1,1,0,'{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}',$true,$true,$false)
if ($null -eq $i) { exit 2 }
if ($i.FormatID -ne '{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}') {
  $p=New-Object -ComObject WIA.ImageProcess
  $p.Filters.Add($p.FilterInfos.Item('Convert').FilterID)
  $p.Filters.Item(1).Properties.Item('FormatID').Value='{B96B3CAE-0728-11D3-9D7B-0000F81EF32E}'
  $i=$p.Apply($i)
}
$i.SaveFile($env:ARY_SCAN_TARGET)
"""
            try:
                p=subprocess.run(["powershell.exe","-NoProfile","-STA","-Command",ps],env=env,timeout=180,capture_output=True)
            except (OSError,subprocess.TimeoutExpired): abort(503)
            if p.returncode or not target.is_file() or target.stat().st_size>25*1024*1024: abort(503)
            raw=target.read_bytes()
            if not raw.startswith(b"\xff\xd8\xff"): abort(503)
            from flask import Response
            return Response(raw,mimetype="image/jpeg")
    finally: SCAN_LOCK.release()

if __name__=="__main__":
    if not (DIST/"interno"/"vales"/"index.html").is_file():
        raise SystemExit("Compila Astro antes: npm ci y npm run build.")
    print("SOLO PRUEBAS. Abre "+ORIGIN+"; código de acceso: "+TOKEN,flush=True)
    print("Archivos de prueba: "+str(DATA),flush=True)
    app.run(host="127.0.0.1",port=8765,debug=False,use_reloader=False)

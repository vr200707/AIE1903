"""Import the five fictional trial résumés and create local portal accounts."""
import argparse
import json
import os
import secrets
from pathlib import Path

from pypdf import PdfReader

from app.portal_api import store_pdf
from app.portal_store import ROOT, account, create_account, db, initialize

SAMPLES = [
    ("cv_01_academic_standard_en.pdf","Evelyn R. Hart","+1 555-0107","University of Calder","PhD, Computer Science","Employed","Assistant Professor of Human-Centered AI","Northbridge Institute of Technology","Studies model calibration, causal evaluation, and clinician-facing decision support."),
    ("cv_02_industry_ats_en.pdf","Marcus T. Chen","+1 555-0118","Lakeview University","MS, Statistics","Employed","Senior Data Scientist","Rainline Analytics","Builds forecasting, pricing, and experimentation systems."),
    ("cv_03_modern_two_column_en.pdf","Priya N. Rao","+1 555-0134","Lakeview University","MS, Applied Statistics","Employed","Product Analytics Lead","", "Explores product metrics, experimental design, and reproducible analytics."),
    ("cv_04_chinese_campus_cn.pdf","Yucheng Lin","138-0000-0000","Xinghai University","Bachelor’s, Data Science and Big Data Technology","Studying","Data Science Student","Xinghai University","Built a retention dashboard and evaluated campus second-hand market demand forecasts."),
    ("cv_05_creative_infographic_en.pdf","Sofia Alvarez","+34 555 0190","Madrid Design School","MA, Service Design","Employed","Senior UX Researcher","Northline Mobility","Led usability and accessibility research and developed a shared research repository."),
]


def seed(source,reviewer_email):
    initialize()
    credentials_path=ROOT/"trial-credentials.json"
    old=json.loads(credentials_path.read_text()) if credentials_path.is_file() else {}
    entries={}
    with db() as conn:
        reviewer=old.get("reviewer",{"email":reviewer_email,"password":secrets.token_urlsafe(13)})
        if reviewer["email"]!=reviewer_email:
            raise SystemExit("The existing trial credentials belong to another reviewer.")
        if not account(conn,reviewer_email):
            create_account(conn,email=reviewer_email,password=reviewer["password"],
                           role="reviewer",name="Steven",company="sy")
        for filename,name,phone,school,degree,stage,position,institution,summary in SAMPLES:
            cv=source/filename
            if not PdfReader(cv).pages:
                raise ValueError("An empty résumé was supplied: "+filename)
            credential=old.get(filename,{"email":"candidate-"+secrets.token_hex(4)+"@example.test",
                                         "password":secrets.token_urlsafe(13)})
            credential["name"]=name
            owner=account(conn,credential["email"])
            if not owner:
                owner=create_account(conn,email=credential["email"],password=credential["password"],
                     role="candidate",name=name,phone=phone,school=school,degree=degree,stage=stage)
            if not conn.execute("SELECT 1 FROM packages WHERE owner=? AND filename=?",(owner["id"],filename)).fetchone():
                candidate={
                    "basic_info":{"name":name,"position":position,"institution":institution or "Employer listed in the résumé",
                                  "research_interests":[]},
                    "education_employment":{"education":[{"degree":degree,"institution":school,"outcomes":[]}]},
                    "overall_evaluation":{"summary":summary},
                }
                demo={"mode":"Offline sample profile","profile":{"schema_version":"1.0.0","candidate":candidate},
                      "claims":["Supporting source for "+degree+" at "+school]}
                store_pdf(conn,owner["id"],filename,cv.read_bytes(),json.dumps(demo,ensure_ascii=False))
            entries[filename]=credential
    data=json.dumps({"reviewer":reviewer,**entries},ensure_ascii=False,indent=2)
    descriptor=os.open(credentials_path,os.O_WRONLY|os.O_CREAT|os.O_TRUNC,0o600)
    with os.fdopen(descriptor,"w") as file:
        file.write(data)
    print(f"Created one reviewer and {len(entries)} candidate accounts. Credentials are saved in the private local portal directory.")


if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("source",type=Path)
    parser.add_argument("reviewer_email")
    args=parser.parse_args()
    seed(args.source,args.reviewer_email)

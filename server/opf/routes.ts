import { Router, type Request, type Response } from "express";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { createRun, getRun, listRuns, updateRun, interruptPendingRuns } from "../db";

const router = Router();
const supported = new Set([14, 30, 57, 118, 300]);
let queue = Promise.resolve();
const publicRun = (r: any) => ({ id:r.id, status:r.status, caseName:r.caseName, busCount:r.busCount, createdAt:r.createdAt, summary:r.summaryJson ? JSON.parse(r.summaryJson) : null, errorMessage:r.errorMessage });

function executePython(input: object): Promise<any> {
  return new Promise((resolve,reject) => {
    const script = path.resolve(process.cwd(), "python", "opf_engine.py");
    const child = spawn(process.env.PYTHON_BIN || "python3", [script], { stdio:["pipe","pipe","pipe"] });
    let out="", err="";
    const timeout=setTimeout(()=>child.kill("SIGTERM"), 9*60*1000);
    child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
    child.stdout.on("data", x=>out+=x); child.stderr.on("data", x=>err+=x);
    child.on("error", e=>{clearTimeout(timeout);reject(e)});
    child.on("close", code=>{clearTimeout(timeout); if(code!==0) return reject(new Error(err.slice(-3000)||`Python worker exited ${code}`)); try{resolve(JSON.parse(out))}catch{reject(new Error("Python worker returned invalid JSON"))} });
    child.stdin.end(JSON.stringify(input));
  });
}

async function runBackground(id:string, busCount:number) {
  try {
    await updateRun(id,{status:"running"});
    const result=await executePython({busCount,trainingSamples:24});
    const summary={...result.summary,provenance:result.provenance.status,branches:result.case.branchCount,generators:result.case.generatorCount};
    await updateRun(id,{status:"completed",summaryJson:JSON.stringify(summary),resultJson:JSON.stringify(result)});
  } catch(error) {
    const message=error instanceof Error?error.message:String(error);
    await updateRun(id,{status:"failed",errorMessage:message.slice(0,4000)}).catch(console.error);
  }
}

router.get("/cases", (_req,res)=>res.json({cases:[14,30,57,118,300].map(busCount=>({id:`synthetic-${busCount}`,name:`Synthetic ${busCount}-bus mesh`,busCount,source:"Generated demo topology",status:"demo"}))}));
router.get("/runs", async (_req,res)=>{try{const rows=await listRuns();res.json({runs:rows.map(publicRun)})}catch(e){res.status(503).json({error:"Run history database unavailable"})}});
router.get("/runs/:id", async (req,res)=>{try{const row=await getRun(req.params.id);if(!row)return res.status(404).json({error:"Run not found"});res.json({...publicRun(row),result:row.resultJson?JSON.parse(row.resultJson):null})}catch{res.status(503).json({error:"Run history database unavailable"})}});
router.post("/runs", async (req:Request,res:Response)=>{
  const busCount=Number(req.body?.busCount);
  if(!supported.has(busCount)) return res.status(400).json({error:"Choose one of the supported synthetic demo sizes: 14, 30, 57, 118, or 300 buses."});
  const id=randomUUID();
  try {
    await createRun({id,status:"queued",caseName:`Synthetic ${busCount}-bus mesh`,busCount});
    queue=queue.then(()=>runBackground(id,busCount)).catch(console.error);
    res.status(202).json({id,status:"queued"});
  } catch(e) { res.status(503).json({error:"Could not save this run. Check the managed database migration and retry."}); }
});

export async function recoverInterruptedRuns(){ await interruptPendingRuns(); }
export default router;

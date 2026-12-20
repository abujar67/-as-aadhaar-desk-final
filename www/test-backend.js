/* Isolated, fictional data only. No network transport or production credentials. */
(() => {
  "use strict";
  const prefix = "as_crystal_test_v1:";
  function storage(raw) {
    return new Proxy({}, {
      get(_, key) {
        if (key === "getItem") return k => raw.getItem(prefix + k);
        if (key === "setItem") return (k,v) => raw.setItem(prefix + k,v);
        if (key === "removeItem") return k => raw.removeItem(prefix + k);
      },
      ownKeys() { return Object.keys(raw).filter(k=>k.startsWith(prefix)).map(k=>k.slice(prefix.length)); },
      getOwnPropertyDescriptor() { return { enumerable:true, configurable:true }; }
    });
  }
  const local = storage(window.localStorage), session = storage(window.sessionStorage);
  const profile = (id,name,branch,role="STAFF") => ({id,customId:id,name,mobileNumber:"",bankName:"DEMO BANK",branchName:branch,bank:"DEMO BANK",branch,role,status:"Active",salaryDailyRate:300});
  const seed = () => ({staff:[profile("test-admin","Demo Admin","ALL","ADMIN"),profile("test-staff","Demo Staff","SURI"),profile("test-staff2","Demo Colleague","SURI"),profile("test-other","Demo Other Branch","BOLPUR")],pins:{"test-admin":"9000","test-staff":"1001","test-staff2":"1002","test-other":"1003"},entries:[],agents:{pranab:{name:"Pranab",rate:230},"munna p":{name:"Munna P",rate:200},"demo associate":{name:"Demo Associate",rate:250}},payments:[],salaryPayments:[],attendance:[],investments:[],weeklyFundEvents:[],weeklyClosings:[],backup:null,loginHistory:[],auditHistory:[]});
  const read = () => JSON.parse(local.getItem("demo_database") || "null") || seed();
  const save = db => local.setItem("demo_database",JSON.stringify(db));
  const norm = s=>String(s||"").trim().toLowerCase();
  const scoped = (r,p)=>norm(r.bankName||r.bank)===norm(p.bankName)&&norm(r.branchName||r.branch)===norm(p.branchName);
  function subset(db,p) {
    const {pins,backup,loginHistory,auditHistory,...data}=db;
    data.staff=data.staff.map(({pin,...s})=>s);
    if(p.role!=="ADMIN"){
      data.staff=data.staff.filter(s=>scoped(s,p));
      data.entries=data.entries.filter(r=>scoped(r,p));data.payments=data.payments.filter(r=>scoped(r,p));
      for(const k of ["salaryPayments","attendance","investments","weeklyFundEvents","weeklyClosings"])data[k]=[];
    }
    return data;
  }
  function current(db) {const p=db.staff.find(s=>s.id===session.getItem("demo_user")&&s.status==="Active"); if(!p)throw Error("Test session has expired. Log in again.");return p;}
  function api(action,data,credentials={}) {
    const db=read();
    if(action==="login"){
      const id=Object.keys(db.pins).find(id=>db.pins[id]===credentials.pin);
      const p=db.staff.find(s=>s.id===id&&s.status==="Active");
      db.loginHistory=[{timestamp:new Date().toISOString(),name:p?.name||"Unknown test user",status:p?"Success":"Failed"},...(db.loginHistory||[])].slice(0,100);save(db);
      if(!p)throw Error("Invalid test PIN.");
      session.setItem("demo_user",p.id);save(db);
      return {success:true,sessionToken:"local-test-session",profile:p,data:subset(db,p)};
    }
    const p=current(db),admin=p.role==="ADMIN";
    if(action==="sync"){
      const previousEntries=Array.from(db.entries);
      const keys=["entries","payments","staff","agents","salaryPayments","attendance","investments","weeklyFundEvents","weeklyClosings"];
      if(admin){for(const k of keys)if(data[k]!==undefined)db[k]=data[k];}
      else {
        const owns=r=>r.staffId===p.id&&scoped(r,p);
        for(const k of ["entries","payments"])if(Array.isArray(data[k]))db[k]=[...db[k].filter(r=>!owns(r)),...data[k].filter(owns)];
        db.agents={...data.agents,...db.agents};
      }
      const next=new Map(db.entries.map(r=>[r.id,r]));for(const old of previousEntries){const row=next.get(old.id);if(!row||JSON.stringify(row)!==JSON.stringify(old)){db.auditHistory=[{timestamp:new Date().toISOString(),name:p.name,action:row?"Edit":"Delete",record:old.customerName||old.type,id:old.id},...(db.auditHistory||[])].slice(0,100);}}
      save(db);return {success:true};
    }
    if(action==="load"||action==="adminLoad"){if(action==="adminLoad"&&!admin)throw Error("Admin only");return {success:true,data:subset(db,p)};}
    if(action==="syncError")return {success:true};
    if(!admin)throw Error("Admin only");
    if(action==="adminReportLogs")return {success:true,data:{login:db.loginHistory||[],audit:db.auditHistory||[]}};
    if(action==="adminBackupNow"){db.backup={lastBackupAt:new Date().toISOString(),fileName:"LOCAL_TEST_BACKUP.json",snapshot:subset(db,p)};save(db);return {success:true,data:db.backup};}
    if(action==="adminBackupStatus")return {success:true,data:db.backup||{}};
    throw Error("Unavailable in isolated test: "+action+". Production integration intentionally disabled.");
  }
  function setPin(id,pin){const db=read();if(current(db).role!=="ADMIN")throw Error("Admin only");if(!/^\d{4}$/.test(pin))throw Error("PIN must have four digits");if(Object.keys(db.pins).some(k=>k!==id&&db.pins[k]===pin))throw Error("PIN already in use");db.pins[id]=pin;save(db);}
  window.CrystalTest={local,session,api,setPin};
})();

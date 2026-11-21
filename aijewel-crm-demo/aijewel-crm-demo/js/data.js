/* ============================================================
   AIJewel CRM — Mock Data Layer
   Simulates: MockWhatsAppProvider, MockMetaProvider, MockVoiceProvider,
   MockCalendarProvider, MockAIProvider — as described in the spec.
   All data persists to localStorage so the demo behaves statefully.
   ============================================================ */

const LS_KEY = "aijewel_crm_demo_v1";

const FIRST_NAMES = ["Ramesh","Anand","Lakshmi","Vijay","Priya","Suresh","Deepa","Kumar","Meena","Arjun","Kavitha","Sanjay","Divya","Rahul","Sowmya","Ganesh","Nithya","Harish","Pooja","Karthik"];
const SHOP_WORDS = ["Jewellery","Gold","Diamonds","Ornaments","Gems","Silver House","Jewels"];
const LOCATIONS = ["Coimbatore","Madurai","Trichy","Erode","Salem","Chennai","Vellore","Tirupur","Thanjavur","Karur"];
const SOURCES = ["WHATSAPP_GROUP","META_ADS","INSTAGRAM","WEBSITE","REFERRAL","WALK_IN"];
const STATUSES = ["NEW","CONTACTED","QUALIFIED","MEETING_SCHEDULED","FOLLOW_UP","CONVERTED","LOST"];
const EMPLOYEES = ["Priya","Ravi","Suresh","Deepa"];

function seedLeads(n){
  const leads = [];
  for(let i=1;i<=n;i++){
    const fn = FIRST_NAMES[i % FIRST_NAMES.length];
    const shop = `${fn} ${SHOP_WORDS[i % SHOP_WORDS.length]}`;
    const status = STATUSES[i % STATUSES.length];
    leads.push({
      id: "LD-" + (1000+i),
      name: fn,
      shop: shop,
      phone: "+91 " + (90000+i*7).toString().padStart(5,"0") + " " + (10000+i*3).toString().slice(0,5),
      email: fn.toLowerCase() + i + "@example.com",
      location: LOCATIONS[i % LOCATIONS.length],
      source: SOURCES[i % SOURCES.length],
      status: status,
      assignedTo: EMPLOYEES[i % EMPLOYEES.length],
      tags: i % 3 === 0 ? ["VIP"] : (i % 5 === 0 ? ["Bulk Buyer"] : []),
      notes: "Interested in wedding collection.",
      lastContact: daysAgo(i % 30),
      nextFollowUp: i % 4 === 0 ? daysAhead(i % 10 + 1) : null,
      createdAt: daysAgo(30 + (i % 60)),
    });
  }
  return leads;
}

function daysAgo(n){ const d = new Date(); d.setDate(d.getDate()-n); return d.toISOString(); }
function daysAhead(n){ const d = new Date(); d.setDate(d.getDate()+n); return d.toISOString(); }
function fmtDate(iso){ if(!iso) return "-"; const d = new Date(iso); return d.toLocaleDateString('en-IN',{day:'2-digit',month:'short',year:'numeric'}); }
function fmtDateTime(iso){ const d = new Date(iso); return d.toLocaleString('en-IN',{day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'}); }
function timeAgo(iso){
  const diff = Date.now() - new Date(iso).getTime();
  const h = Math.floor(diff/3600000);
  if(h < 1) return "just now";
  if(h < 24) return h+"h ago";
  return Math.floor(h/24)+"d ago";
}

function seedWhatsAppConversations(leads){
  const convos = [];
  const sample = leads.slice(0, 12);
  const scripts = [
    ["Hi, I'm interested in your bridal jewellery collection.","Hello! Thanks for reaching out. We'd love to show you our latest bridal designs — do you have a budget range in mind?","Around ₹2-3 lakh for a full set.","Perfect, that fits well with our Regal Bridal line. Would you like to book a store visit or a video call?"],
    ["Do you have gold coin schemes?","Yes! We run a 11-month gold savings scheme with 1 month bonus. Would you like the brochure?","Yes please send it.","Sending it right away — check your inbox in a moment."],
    ["What's the making charge on gold chains right now?","Making charges are currently 8% for chains above 10g. Would you like to see today's designs?","Sure.","Great, I'll share a catalog shortly."],
  ];
  sample.forEach((lead, idx) => {
    const script = scripts[idx % scripts.length];
    const msgs = [];
    let t = Date.now() - (idx+1)*3600000*6;
    script.forEach((text, i) => {
      msgs.push({
        id: "MSG-"+lead.id+"-"+i,
        from: i % 2 === 0 ? "customer" : "business",
        text,
        time: new Date(t).toISOString(),
        status: i % 2 === 0 ? "READ" : (idx % 4 === 0 ? "DELIVERED" : "READ"),
      });
      t += 1000*60*7;
    });
    convos.push({ leadId: lead.id, name: lead.name, shop: lead.shop, phone: lead.phone, messages: msgs, unread: idx < 3 ? (idx+1) : 0, callPermissionGranted: idx % 3 === 0 });
  });
  return convos;
}

const AI_REPLY_BANK = [
  "Thanks for your message! Based on our knowledge base, we offer 22K and 18K gold options — would you like pricing for a specific weight?",
  "Great question — our current making charges are listed in our Pricing guide. Let me get you exact figures for the item you're interested in.",
  "We'd be happy to arrange a store visit or video consultation. What day works best for you?",
  "I don't have enough information in our knowledge base to answer that precisely — I've flagged this for a team member to follow up (escalateToHuman = true).",
];

function seedCampaigns(){
  return [
    { id:"CMP-1", name:"September Offer", channel:"WhatsApp", audience:"All Leads", status:"ACTIVE", scheduled:daysAgo(4), leads:450, sent:440, responses:320, spend:0, ctr:null },
    { id:"CMP-2", name:"Meta Ads – Jewellery", channel:"Meta Ads", audience:"Custom", status:"SCHEDULED", scheduled:daysAhead(1), leads:320, sent:0, responses:0, spend:18000, ctr:2.4 },
    { id:"CMP-3", name:"Festival Campaign", channel:"Instagram", audience:"All Leads", status:"COMPLETED", scheduled:daysAgo(14), leads:780, sent:760, responses:520, spend:22000, ctr:3.1 },
    { id:"CMP-4", name:"New Product Launch", channel:"WhatsApp", audience:"Customers", status:"ACTIVE", scheduled:daysAgo(2), leads:210, sent:200, responses:140, spend:0, ctr:null },
    { id:"CMP-5", name:"Diwali Special", channel:"Meta Ads", audience:"Custom", status:"DRAFT", scheduled:daysAhead(6), leads:0, sent:0, responses:0, spend:0, ctr:null },
  ];
}

function seedCalls(leads){
  const calls = [];
  const sample = leads.slice(0,10);
  const outcomes = ["Interested","No Answer","Follow-up","Not Interested","Booked Meeting"];
  const types = ["Manual","Automated"];
  sample.forEach((lead,i)=>{
    calls.push({
      id:"CALL-"+(2000+i),
      leadId: lead.id, customer: lead.name, employee: EMPLOYEES[i % EMPLOYEES.length],
      date: daysAgo(i), duration: (60 + i*37) % 480, type: types[i % types.length],
      status: i % 5 === 0 ? "Missed" : "Completed",
      outcome: outcomes[i % outcomes.length],
      hasRecording: i % 5 !== 0,
      callDirection: i % 3 === 0 ? "incoming" : "outgoing",
      hasTranscript: i % 5 !== 0,
    });
  });
  return calls;
}

function seedMeetings(leads){
  const sample = leads.slice(0,6);
  const times = ["10:00 AM","11:30 AM","2:00 PM","4:00 PM"];
  return sample.map((lead,i)=>({
    id:"MTG-"+(3000+i),
    leadId: lead.id, customer: lead.name, shop: lead.shop,
    date: i % 2 === 0 ? daysAhead(i+1) : daysAgo(i),
    time: times[i % times.length],
    type: i % 2 === 0 ? "Store Demo" : "Follow-up",
    status: i % 2 === 0 ? "Open" : "Completed",
  }));
}

function seedKB(){
  return [
    { id:"KB-1", title:"Who is AIJewel?", category:"Company", status:"Published", updated:daysAgo(20), content:"AIJewel is a jewellery retailer offering gold, diamond and silver collections across Tamil Nadu, with a focus on bridal and festival jewellery." },
    { id:"KB-2", title:"Kiosk Features", category:"Product", status:"Published", updated:daysAgo(10), content:"Our in-store kiosk lets customers browse the full catalog, check live gold rates, and try on designs virtually." },
    { id:"KB-3", title:"Pricing Information", category:"Pricing", status:"Published", updated:daysAgo(5), content:"Gold pricing follows the daily market rate plus making charges (8-14% depending on design complexity). GST is charged at 3%." },
    { id:"KB-4", title:"FAQs", category:"FAQ", status:"Published", updated:daysAgo(3), content:"Common questions about exchange policy, buyback rates, and certification (BIS hallmark on all items)." },
    { id:"KB-5", title:"Warranty Policy", category:"Support", status:"Published", updated:daysAgo(1), content:"All diamond jewellery comes with a lifetime warranty on craftsmanship; gold jewellery has a 1-year exchange guarantee." },
  ];
}

function seedUsers(){
  return [
    { id:"U-1", name:"Admin", email:"admin@aijewel.com", role:"ADMIN", status:"Active", lastLogin:daysAgo(0) },
    { id:"U-2", name:"Priya", email:"priya@aijewel.com", role:"MARKETING_MANAGER", status:"Active", lastLogin:daysAgo(0) },
    { id:"U-3", name:"Ravi", email:"ravi@aijewel.com", role:"SALES", status:"Active", lastLogin:daysAgo(1) },
    { id:"U-4", name:"Suresh", email:"suresh@aijewel.com", role:"SALES", status:"Active", lastLogin:daysAgo(1) },
    { id:"U-5", name:"Deepa", email:"deepa@aijewel.com", role:"MARKETING_EXECUTIVE", status:"Inactive", lastLogin:daysAgo(28) },
  ];
}

function seedAuditLog(){
  const actions = ["Create Lead","Update Lead","Send WhatsApp","Login","Create Meeting","Import Leads","Campaign Sent"];
  const users = ["Admin","Priya","Ravi","Suresh"];
  const log = [];
  for(let i=0;i<24;i++){
    log.push({
      id:"AL-"+i, time: daysAgo(i*0.3), user: users[i % users.length],
      action: actions[i % actions.length], entity:"Lead", entityId:"LD-"+(1000+i),
      ip: "192.168.1." + (10+i%40),
    });
  }
  return log;
}

function seedNotifications(){
  return [
    { id:1, title:"New Lead", desc:"Kumar Jewellery submitted an enquiry", time: daysAgo(0.08), icon:"👤", type:"lead" },
    { id:2, title:"Meeting Booked", desc:"Tomorrow 10:00 AM with Ramesh Jewellers", time: daysAgo(0.2), icon:"📅", type:"meeting" },
    { id:3, title:"Campaign Completed", desc:"September AIJewel Campaign finished", time: daysAgo(0.3), icon:"📣", type:"campaign" },
    { id:4, title:"WhatsApp Reply", desc:"Ramesh Jewellers replied to your message", time: daysAgo(0.35), icon:"💬", type:"whatsapp" },
    { id:5, title:"Follow-up Due", desc:"Anand Gold — follow up today", time: daysAgo(0.5), icon:"⏰", type:"followup" },
    { id:6, title:"System Update", desc:"Maintenance completed successfully", time: daysAgo(0.6), icon:"⚙️", type:"system" },
  ];
}

function freshState(){
  const leads = seedLeads(124);
  return {
    leads,
    whatsapp: seedWhatsAppConversations(leads),
    campaigns: seedCampaigns(),
    calls: seedCalls(leads),
    meetings: seedMeetings(leads),
    kb: seedKB(),
    users: seedUsers(),
    audit: seedAuditLog(),
    notifications: seedNotifications(),
    auditSeq: 100,
  };
}

const Store = {
  data: null,
  load(){
    try{
      const raw = localStorage.getItem(LS_KEY);
      if(raw){ this.data = JSON.parse(raw); return; }
    }catch(e){ /* fall through to fresh */ }
    this.data = freshState();
    this.save();
  },
  save(){
    localStorage.setItem(LS_KEY, JSON.stringify(this.data));
  },
  reset(){
    localStorage.removeItem(LS_KEY);
    this.load();
  },
  logAction(user, action, entity, entityId){
    this.data.auditSeq++;
    this.data.audit.unshift({ id:"AL-"+this.data.auditSeq, time:new Date().toISOString(), user, action, entity, entityId, ip:"127.0.0.1" });
    this.save();
  },
  notify(title, desc, icon, type){
    this.data.notifications.unshift({ id: Date.now(), title, desc, time:new Date().toISOString(), icon, type });
    this.save();
  }
};

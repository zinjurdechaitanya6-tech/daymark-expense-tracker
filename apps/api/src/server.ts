import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import morgan from 'morgan';
import multer from 'multer';
import { suggestCategory, type CategoryExample } from './categorize.js';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { parse } from 'csv-parse/sync';

const prisma = new PrismaClient();
const app = express();
const trustProxy = process.env.TRUST_PROXY?.trim();
if (trustProxy && trustProxy.toLowerCase() !== 'false' && trustProxy.toLowerCase() !== 'true') {
  app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy.split(',').map(s => s.trim()).filter(Boolean));
}
const PORT = Number(process.env.PORT || 4000);
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32 || (process.env.NODE_ENV === 'production' && /^(replace-|change-me|dev-secret)/i.test(JWT_SECRET))) throw new Error('Set a private, randomly generated JWT_SECRET with at least 32 characters.');
app.use(helmet());
app.use(cors({ origin: process.env.WEB_ORIGIN || 'http://localhost:5173' }));
morgan.token('path', (req) => (req as Request).path);
app.use(morgan(':method :path :status :response-time ms'));
app.use(express.json({ limit: '2mb' }));
app.use('/api', rateLimit({ windowMs: 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false }));
app.use('/api/auth', rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }));
const csvUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024,files:1},fileFilter:(_req,file,cb)=>cb(null,/\.csv$/i.test(file.originalname)||['text/csv','application/vnd.ms-excel','text/plain','application/octet-stream'].includes(file.mimetype))});
const imageUpload=multer({storage:multer.memoryStorage(),limits:{fileSize:8*1024*1024,files:1},fileFilter:(_req,file,cb)=>cb(null,file.mimetype.startsWith('image/'))});

declare global { namespace Express { interface Request { userId?: string } } }
const categoryDefaults = [
  ['Food & drink','#6f9a77','utensils','EXPENSE'],['Shopping','#d4a184','shopping-bag','EXPENSE'],['Transport','#7f9fb2','car','EXPENSE'],['Bills & utilities','#a08fc0','house','EXPENSE'],['Entertainment','#d5916f','sparkles','EXPENSE'],['Health','#7ea892','heart-pulse','EXPENSE'],['Travel','#8198bd','plane','EXPENSE'],['Income','#659b70','trending-up','INCOME'],['Other','#a4aaa1','circle','EXPENSE']
] as const;
const fallbackRates:Record<string,number>={USD:1,EUR:0.92,GBP:0.79,INR:83.5,CAD:1.36,AUD:1.52,JPY:149};
let rateCache:{base:string;rates:Record<string,number>;at:number;provider:string}|null=null;
const asyncRoute = (fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { Promise.resolve(fn(req,res,next)).catch(next); };
function auth(req: Request,res: Response,next: NextFunction) { const value=req.headers.authorization; if(!value?.startsWith('Bearer ')) return res.status(401).json({error:'Sign in to continue.'}); try { const payload=jwt.verify(value.slice(7),JWT_SECRET!) as jwt.JwtPayload; if(typeof payload.sub!=='string') throw new Error('Invalid token'); req.userId=payload.sub; next(); } catch { return res.status(401).json({error:'Your session expired. Sign in again.'}); } }
function tokenFor(id:string){return jwt.sign({},JWT_SECRET!,{subject:id,expiresIn:'7d'});}
function authResponse(user:{id:string;name:string;email:string;currency:string}){return {token:tokenFor(user.id),user:{id:user.id,name:user.name,email:user.email,currency:user.currency}};}
const emailSchema=z.string().trim().email().max(254).transform(s=>s.toLowerCase());
const passwordSchema=z.string().min(10,'Use at least 10 characters.').max(128).regex(/[a-zA-Z]/,'Include at least one letter.').regex(/[0-9]/,'Include at least one number.');
const signupSchema=z.object({name:z.string().trim().min(1).max(80),email:emailSchema,password:passwordSchema});
const loginSchema=z.object({email:emailSchema,password:z.string().min(1).max(128)});
const amountSchema=z.coerce.number().finite().positive().max(999999999);
const signedAmountSchema=z.coerce.number().finite().min(-999999999).max(999999999).refine(n=>n!==0,'Amount cannot be zero.');
const currencySchema=z.string().trim().length(3).transform(x=>x.toUpperCase());
const dateSchema=z.coerce.date();
const transactionSchema=z.object({merchant:z.string().trim().min(1).max(150),amount:signedAmountSchema,currency:currencySchema.optional(),date:dateSchema,categoryId:z.string().min(1).optional().nullable(),accountId:z.string().min(1).optional().nullable(),description:z.string().trim().max(500).optional(),note:z.string().trim().max(500).optional(),source:z.enum(['manual','csv','bank export','ocr']).default('manual')});
const budgetSchema=z.object({categoryId:z.string().min(1).optional().nullable(),amount:amountSchema,currency:currencySchema.optional(),startOn:z.coerce.date().optional(),period:z.enum(['monthly','weekly']).default('monthly')});
const recurringSchema=z.object({merchant:z.string().trim().min(1).max(150),amount:amountSchema,currency:currencySchema.optional(),frequency:z.enum(['weekly','monthly','yearly']),pattern:z.string().trim().min(1).max(100).optional(),nextRun:dateSchema,categoryId:z.string().min(1).optional().nullable(),description:z.string().trim().max(500).optional()});
const idParam=z.string().min(1).max(40);
const failValidation=(schema:z.ZodTypeAny,data:unknown)=>{const r=schema.safeParse(data);return r.success?{data:r.data}:{error:r.error.flatten()};};
async function ensureDefaults(userId:string){await prisma.category.createMany({data:categoryDefaults.map(([name,color,icon,type])=>({name,color,icon,type,isDefault:true,userId})),skipDuplicates:true});}
async function getRates(base:string){if(rateCache?.base===base&&Date.now()-rateCache.at<60*60*1000)return rateCache.rates;let rates:Record<string,number>;let provider='fallback';if(process.env.EXCHANGE_RATE_API_KEY){try{const response=await fetch(`https://v6.exchangerate-api.com/v6/${process.env.EXCHANGE_RATE_API_KEY}/latest/${encodeURIComponent(base)}`,{signal:AbortSignal.timeout(4500)});if(!response.ok)throw new Error('Rate provider error');const data=await response.json() as {conversion_rates?:Record<string,number>};if(!data.conversion_rates)throw new Error('No conversion rates');rates=data.conversion_rates;provider='exchangerate-api';}catch{rates=Object.fromEntries(Object.entries(fallbackRates).map(([code,toUsd])=>[code,toUsd/(fallbackRates[base]||1)]));}}else rates=Object.fromEntries(Object.entries(fallbackRates).map(([code,toUsd])=>[code,toUsd/(fallbackRates[base]||1)]));rateCache={base,rates,at:Date.now(),provider};return rates;}
async function amountInBase(amount:number,currency:string,base:string){if(currency===base)return Number(amount.toFixed(2));const rates=await getRates(base);return Number((amount/(rates[currency]||1)).toFixed(2));}
async function categorizeForUser(userId:string,description:string){const rule=suggestCategory(description);if(rule)return rule;const examples=await prisma.transaction.findMany({where:{userId,categoryId:{not:null}},select:{merchant:true,description:true,category:{select:{name:true}}},orderBy:{date:'desc'},take:500});return suggestCategory(description,examples as CategoryExample[]);}
app.get('/api/health',(_req,res)=>res.json({ok:true,service:'daymark-api'}));
app.post('/api/auth/register',asyncRoute(async(req,res)=>{const parsed=failValidation(signupSchema,req.body);if('error'in parsed)return res.status(400).json({error:'Please check your details.',details:parsed.error});const {name,email,password}=parsed.data;const exists=await prisma.user.findUnique({where:{email}});if(exists)return res.status(409).json({error:'An account with this email already exists.'});const passwordHash=await bcrypt.hash(password,12);const user=await prisma.user.create({data:{name,email,passwordHash},select:{id:true,name:true,email:true,currency:true}});await Promise.all([ensureDefaults(user.id),prisma.account.create({data:{userId:user.id,name:'Everyday',type:'bank',currency:user.currency}})]);return res.status(201).json(authResponse(user));}));
app.post('/api/auth/login',asyncRoute(async(req,res)=>{const parsed=failValidation(loginSchema,req.body);if('error'in parsed)return res.status(400).json({error:'Enter a valid email and password.'});const user=await prisma.user.findUnique({where:{email:parsed.data.email}});if(!user||!(await bcrypt.compare(parsed.data.password,user.passwordHash)))return res.status(401).json({error:'Email or password is incorrect.'});return res.json(authResponse(user));}));
app.get('/api/auth/me',auth,asyncRoute(async(req,res)=>{const user=await prisma.user.findUnique({where:{id:req.userId!},select:{id:true,name:true,email:true,currency:true}});if(!user)return res.status(401).json({error:'Account not found.'});res.json({user});}));
app.use('/api',auth);
app.get('/api/accounts',asyncRoute(async(req,res)=>{let accounts=await prisma.account.findMany({where:{userId:req.userId!,isArchived:false},orderBy:{createdAt:'asc'}});if(!accounts.length){const user=await prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}});const account=await prisma.account.create({data:{userId:req.userId!,name:'Everyday',type:'bank',currency:user?.currency||'INR'}});accounts=[account];}res.json({accounts});}));
app.post('/api/accounts',asyncRoute(async(req,res)=>{const p=failValidation(z.object({name:z.string().trim().min(1).max(60),type:z.enum(['bank','cash','credit_card','wallet','other']).default('bank'),currency:currencySchema.optional(),openingBalance:z.coerce.number().finite().max(999999999).min(-999999999).default(0)}),req.body);if('error'in p)return res.status(400).json({error:'Invalid account.',details:p.error});const user=await prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}});const account=await prisma.account.create({data:{...p.data,userId:req.userId!,currency:p.data.currency||user?.currency||'INR'}});res.status(201).json({account});}));
app.put('/api/accounts/:id',asyncRoute(async(req,res)=>{const p=failValidation(z.object({name:z.string().trim().min(1).max(60).optional(),type:z.enum(['bank','cash','credit_card','wallet','other']).optional(),currency:currencySchema.optional(),openingBalance:z.coerce.number().finite().max(999999999).min(-999999999).optional(),isArchived:z.boolean().optional()}),req.body);if('error'in p)return res.status(400).json({error:'Invalid account.',details:p.error});const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid account id.'});const changed=await prisma.account.updateMany({where:{id:id.data,userId:req.userId!},data:p.data});if(!changed.count)return res.status(404).json({error:'Account not found.'});res.json({account:await prisma.account.findFirst({where:{id:id.data,userId:req.userId!}})});}));
app.delete('/api/accounts/:id',asyncRoute(async(req,res)=>{const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid account id.'});const deleted=await prisma.account.deleteMany({where:{id:id.data,userId:req.userId!}});if(!deleted.count)return res.status(404).json({error:'Account not found.'});res.status(204).end();}));
app.get('/api/categories',asyncRoute(async(req,res)=>{const categories=await prisma.category.findMany({where:{userId:req.userId!},orderBy:{name:'asc'}});res.json({categories});}));
app.post('/api/categories',asyncRoute(async(req,res)=>{const schema=z.object({name:z.string().trim().min(1).max(40),type:z.enum(['EXPENSE','INCOME']).default('EXPENSE'),color:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),icon:z.string().max(40).optional()});const p=failValidation(schema,req.body);if('error'in p)return res.status(400).json({error:'Invalid category.',details:p.error});const category=await prisma.category.create({data:{...p.data,userId:req.userId!}});res.status(201).json({category});}));
app.put('/api/categories/:id',asyncRoute(async(req,res)=>{const p=failValidation(z.object({name:z.string().trim().min(1).max(40).optional(),type:z.enum(['EXPENSE','INCOME']).optional(),color:z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),icon:z.string().max(40).optional()}),req.body);if('error'in p)return res.status(400).json({error:'Invalid category.'});const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid category id.'});const updated=await prisma.category.updateMany({where:{id:id.data,userId:req.userId!,isDefault:false},data:p.data});if(!updated.count)return res.status(404).json({error:'Category not found or cannot be edited.'});res.json({category:await prisma.category.findFirst({where:{id:id.data,userId:req.userId!}})});}));
app.delete('/api/categories/:id',asyncRoute(async(req,res)=>{const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid category id.'});const result=await prisma.category.deleteMany({where:{id:id.data,userId:req.userId!,isDefault:false}});if(!result.count)return res.status(404).json({error:'Category not found or cannot be removed.'});res.status(204).end();}));
app.get('/api/transactions',asyncRoute(async(req,res)=>{
  const query=z.object({
    from:dateSchema.optional(),to:dateSchema.optional(),categoryId:z.string().optional(),search:z.string().trim().max(100).optional(),
    page:z.coerce.number().int().min(1).default(1),size:z.coerce.number().int().min(1).max(100).default(20),
    take:z.coerce.number().int().min(1).max(500).optional(),skip:z.coerce.number().int().min(0).optional()
  }).safeParse(req.query);
  if(!query.success)return res.status(400).json({error:'Invalid filters.',details:query.error.flatten()});
  const {from,to,categoryId,search}=query.data;const size=query.data.take??query.data.size;const skip=query.data.skip??(query.data.page-1)*size;const page=Math.floor(skip/size)+1;
  const where:Prisma.TransactionWhereInput={userId:req.userId!,...((from||to)?{date:{...(from?{gte:from}:{}),...(to?{lte:to}:{})}}:{}),...(categoryId?{categoryId}:{}),...(search?{merchant:{contains:search,mode:'insensitive' as const}}:{})};
  const [items,total]=await Promise.all([
    prisma.transaction.findMany({where,include:{category:{select:{id:true,name:true,color:true,icon:true}},account:true},orderBy:{date:'desc'},skip,take:size}),
    prisma.transaction.count({where})
  ]);
  const transactions=items.map(t=>({...t,note:t.description}));
  res.json({items:transactions,transactions,total,page,size});
}));
app.post('/api/transactions',asyncRoute(async(req,res)=>{
  const p=failValidation(transactionSchema,req.body);if('error'in p)return res.status(400).json({error:'Invalid transaction.',details:p.error});
  const {note,...data}=p.data;let categoryId=data.categoryId||null;
  if(categoryId&&!await prisma.category.findFirst({where:{id:categoryId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your categories.'});
  const user=await prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}});const baseCurrency=user?.currency||'INR';const currency=data.currency||baseCurrency;
  let accountId=data.accountId;if(accountId&&!await prisma.account.findFirst({where:{id:accountId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your accounts.'});
  if(!accountId)accountId=(await prisma.account.findFirst({where:{userId:req.userId!,isArchived:false},orderBy:{createdAt:'asc'}}))?.id||null;
  let transaction=await prisma.transaction.create({data:{...data,description:data.description||note,categoryId,accountId,amountBase:await amountInBase(data.amount,currency,baseCurrency),baseCurrency,userId:req.userId!,currency},include:{category:true,account:true}});
  let suggestion:Awaited<ReturnType<typeof categorizeForUser>>=null;
  if(!categoryId){
    suggestion=data.amount<0?{categoryName:'Income',method:'rule',confidence:1}:await categorizeForUser(req.userId!,data.description||data.merchant);
    if(suggestion){const category=await prisma.category.findFirst({where:{userId:req.userId!,name:suggestion.categoryName}});if(category)transaction=await prisma.transaction.update({where:{id:transaction.id},data:{categoryId:category.id},include:{category:true,account:true}});else suggestion=null;}
  }
  res.status(201).json({transaction,suggestion:suggestion?{category:suggestion.categoryName,method:suggestion.method,confidence:suggestion.confidence}:null});
}));
app.put('/api/transactions/:id',asyncRoute(async(req,res)=>{const p=failValidation(transactionSchema.partial(),req.body);if('error'in p)return res.status(400).json({error:'Invalid transaction.',details:p.error});const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid transaction id.'});const existing=await prisma.transaction.findFirst({where:{id:id.data,userId:req.userId!}});if(!existing)return res.status(404).json({error:'Transaction not found.'});if(p.data.categoryId&&!await prisma.category.findFirst({where:{id:p.data.categoryId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your categories.'});if(p.data.accountId&&!await prisma.account.findFirst({where:{id:p.data.accountId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your accounts.'});const {note,...data}=p.data;const currency=data.currency||existing.currency;const amount=data.amount??Number(existing.amount);const user=await prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}});const baseCurrency=user?.currency||'INR';await prisma.transaction.update({where:{id:id.data},data:{...data,...(note?{description:data.description||note}:{}),currency,amountBase:await amountInBase(amount,currency,baseCurrency),baseCurrency}});res.json({transaction:await prisma.transaction.findFirst({where:{id:id.data,userId:req.userId!},include:{category:true,account:true}})});}));
app.delete('/api/transactions/:id',asyncRoute(async(req,res)=>{const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid transaction id.'});const deleted=await prisma.transaction.deleteMany({where:{id:id.data,userId:req.userId!}});if(!deleted.count)return res.status(404).json({error:'Transaction not found.'});res.status(204).end();}));
app.post('/api/transactions/import',asyncRoute(async(req,res)=>{
  const p=failValidation(z.object({csv:z.string().min(1).max(1_500_000),source:z.enum(['csv','bank export']).default('csv')}),req.body);
  if('error'in p)return res.status(400).json({error:'Upload a CSV file under 1.5 MB.'});
  let rows:Record<string,string>[];
  try{rows=parse(p.data.csv,{columns:(headers:string[])=>headers.map(h=>h.trim().toLowerCase()),skip_empty_lines:true,trim:true,relax_column_count:true,bom:true});}
  catch{return res.status(400).json({error:'Could not parse this CSV file.'});}
  const [categories,user,account,history]=await Promise.all([
    prisma.category.findMany({where:{userId:req.userId!}}),
    prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}}),
    prisma.account.findFirst({where:{userId:req.userId!,isArchived:false},orderBy:{createdAt:'asc'}}),
    prisma.transaction.findMany({where:{userId:req.userId!,categoryId:{not:null}},select:{merchant:true,description:true,category:{select:{name:true}}},orderBy:{date:'desc'},take:500})
  ]);
  const byName=new Map(categories.map(c=>[c.name.toLowerCase(),c.id]));
  const imported=[];const errors:string[]=[];
  for(const [index,row] of rows.entries()){
    const merchant=row.merchant||row.description||row.payee||row.name||row.transaction||row['transaction description'];
    const rawAmount=row.amount||row.debit||row.value||row.credit;
    let amount=Number(String(rawAmount||'').replace(/[$,]/g,''));
    if(!row.amount&&!row.debit&&!row.value&&row.credit)amount=-Math.abs(amount);
    const rawDate=row.date||row['transaction date']||row.posted;
    if(!merchant||!Number.isFinite(amount)||amount===0||!rawDate){errors.push(`Row ${index+2}: needs a merchant, date, and non-zero amount.`);continue;}
    const date=new Date(rawDate);if(Number.isNaN(date.getTime())){errors.push(`Row ${index+2}: invalid date.`);continue;}
    let categoryId=byName.get((row.category||'').toLowerCase());
    if(!categoryId){const guess=amount<0?'Income':suggestCategory(merchant,history as CategoryExample[])?.categoryName;categoryId=guess?byName.get(guess.toLowerCase()):undefined;}
    const currency=/^[A-Z]{3}$/i.test(row.currency||'')?(row.currency||'').toUpperCase():(user?.currency||'INR');
    imported.push({merchant:merchant.slice(0,150),amount:Number(amount.toFixed(2)),amountBase:await amountInBase(amount,currency,user?.currency||'INR'),baseCurrency:user?.currency||'INR',currency,date,source:p.data.source,userId:req.userId!,accountId:account?.id||null,categoryId});
  }
  if(imported.length)await prisma.transaction.createMany({data:imported});
  res.status(201).json({imported:imported.length,errors});
}));
app.post('/api/import/csv',csvUpload.single('file'),asyncRoute(async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose a CSV file to import.'});
  const sourceResult=z.enum(['csv','bank export']).default('csv').safeParse(req.body.source);if(!sourceResult.success)return res.status(400).json({error:'Choose a supported import format.'});const source=sourceResult.data;
  let rawMapping:unknown={};try{rawMapping=req.body.mapping?JSON.parse(req.body.mapping):{};}catch{return res.status(400).json({error:'Invalid column mapping.'});}
  const mappingResult=z.object({date:z.string().optional(),description:z.string().optional(),amount:z.string().optional(),type:z.string().optional(),currency:z.string().optional(),category:z.string().optional()}).safeParse(rawMapping);
  if(!mappingResult.success)return res.status(400).json({error:'Invalid column mapping.',details:mappingResult.error.flatten()});
  let rows:Record<string,string>[];
  try{rows=parse(req.file.buffer.toString('utf8'),{columns:(headers:string[])=>headers.map(h=>h.trim().toLowerCase()),skip_empty_lines:true,trim:true,relax_column_count:true,bom:true});}
  catch{return res.status(400).json({error:'Could not parse this CSV file.'});}
  if(!rows.length)return res.status(400).json({error:'The CSV contains no transactions.'});
  const headers=Object.keys(rows[0]);const chosen=mappingResult.data;
  const column=(key:keyof typeof chosen,...candidates:string[])=>{const name=chosen[key]?.trim().toLowerCase();if(name)return headers.includes(name)?name:null;return candidates.find(x=>headers.includes(x));};
  const dateCol=column('date','date','transaction date','posted','posted date');
  const descriptionCol=column('description','description','merchant','memo','payee','name','transaction');
  const amountCol=column('amount','amount','debit','value','credit');
  if(!dateCol||!descriptionCol||!amountCol)return res.status(400).json({error:'Map date, description, and amount columns to continue.',headers});
  for(const [field,col] of Object.entries({date:dateCol,description:descriptionCol,amount:amountCol,type:chosen.type,currency:chosen.currency,category:chosen.category}))if(col&&!headers.includes(col.toLowerCase()))return res.status(400).json({error:`The mapped ${field} column is not in this CSV.`});
  const [categories,user,account,history]=await Promise.all([
    prisma.category.findMany({where:{userId:req.userId!}}),
    prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}}),
    prisma.account.findFirst({where:{userId:req.userId!,isArchived:false},orderBy:{createdAt:'asc'}}),
    prisma.transaction.findMany({where:{userId:req.userId!,categoryId:{not:null}},select:{merchant:true,description:true,category:{select:{name:true}}},orderBy:{date:'desc'},take:500})
  ]);
  const categoryByName=new Map(categories.map(c=>[c.name.toLowerCase(),c.id]));const errors:string[]=[];const imported=[];
  for(const [index,row] of rows.entries()){
    const merchant=(row[descriptionCol]||'').trim();const raw=String(row[amountCol]||'').trim();
    const parsedAmount=Number(raw.replace(/[$,]/g,'').replace(/^\((.*)\)$/,'-$1'));
    const date=new Date(row[dateCol]||'');
    if(!merchant||!Number.isFinite(parsedAmount)||parsedAmount===0||Number.isNaN(date.getTime())){errors.push(`Row ${index+2}: invalid date, description, or amount.`);continue;}
    const rawType=chosen.type?String(row[chosen.type.toLowerCase()]||'').trim().toLowerCase():'';
    const isIncome=/income|credit|deposit|\bcr\b/.test(rawType);const isExpense=/expense|debit|withdrawal|\bdr\b/.test(rawType);
    const amount=isIncome?-Math.abs(parsedAmount):isExpense?Math.abs(parsedAmount):parsedAmount;
    const rawCurrency=chosen.currency?String(row[chosen.currency.toLowerCase()]||'').trim():'';const currency=/^[a-z]{3}$/i.test(rawCurrency)?rawCurrency.toUpperCase():user?.currency||'INR';
    const suppliedCategory=chosen.category?String(row[chosen.category.toLowerCase()]||'').trim().toLowerCase():'';let categoryId=categoryByName.get(suppliedCategory);
    if(!categoryId){const guess=amount<0?'Income':suggestCategory(merchant,history as CategoryExample[])?.categoryName;categoryId=guess?categoryByName.get(guess.toLowerCase()):undefined;}
    imported.push({merchant:merchant.slice(0,150),description:merchant,amount:Number(amount.toFixed(2)),amountBase:await amountInBase(amount,currency,user?.currency||'INR'),baseCurrency:user?.currency||'INR',currency,date,source,userId:req.userId!,accountId:account?.id||null,categoryId});
  }
  if(imported.length)await prisma.transaction.createMany({data:imported});
  res.status(201).json({imported:imported.length,errors,headers});
}));
app.post('/api/import/ocr',imageUpload.single('image'),asyncRoute(async(req,res)=>{
  if(!req.file)return res.status(400).json({error:'Choose a receipt image to scan.'});
  res.json({status:'stub',filename:req.file.originalname,lines:['Café Latte - 180.00 INR','GST - 9.00 INR','Total - 189.00 INR'],suggestion:{merchant:'Café Latte',amount:189,currency:'INR',date:new Date().toISOString().slice(0,10)}});
}));
app.get('/api/budgets',asyncRoute(async(req,res)=>{
  const now=new Date();
  const [budgets,transactions,user]=await Promise.all([
    prisma.budget.findMany({where:{userId:req.userId!,startOn:{lte:now}},include:{category:true},orderBy:{startOn:'desc'}}),
    prisma.transaction.findMany({where:{userId:req.userId!,date:{lte:now},amount:{gt:0}},select:{categoryId:true,amountBase:true,date:true}}),
    prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}})
  ]);
  const seen=new Set<string>();const rates=await getRates(user?.currency||'INR');
  const active=budgets.filter(b=>{const ends=new Date(b.startOn);if(b.period==='weekly')ends.setDate(ends.getDate()+7);else ends.setMonth(ends.getMonth()+1);const key=`${b.categoryId||'all'}:${b.period}`;if(ends<=now||seen.has(key))return false;seen.add(key);return true;});
  res.json({budgets:active.map(b=>{const end=new Date(b.startOn);if(b.period==='weekly')end.setDate(end.getDate()+7);else end.setMonth(end.getMonth()+1);const start=b.startOn;const baseSpent=transactions.filter(t=>(!b.categoryId||t.categoryId===b.categoryId)&&t.date>=start&&t.date<end).reduce((sum,t)=>sum+Number(t.amountBase),0);const spent=baseSpent*(rates[b.currency]||1);return {...b,spent,remaining:Number(b.amount)-spent};})});
}));
app.post('/api/budgets',asyncRoute(async(req,res)=>{
  const p=failValidation(budgetSchema,req.body);if('error'in p)return res.status(400).json({error:'Invalid budget.',details:p.error});
  if(p.data.categoryId&&!await prisma.category.findFirst({where:{id:p.data.categoryId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your categories.'});
  const startOn=new Date(p.data.startOn||new Date());startOn.setHours(0,0,0,0);if(p.data.period==='monthly')startOn.setDate(1);
  const user=await prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}});const currency=p.data.currency||user?.currency||'INR';
  const where={userId:req.userId!,categoryId:p.data.categoryId||null,period:p.data.period,startOn};
  const existing=await prisma.budget.findFirst({where});
  const budget=existing?await prisma.budget.update({where:{id:existing.id},data:{amount:p.data.amount,currency}}):await prisma.budget.create({data:{amount:p.data.amount,currency,period:p.data.period,startOn,userId:req.userId!,categoryId:p.data.categoryId||null}});
  res.status(existing?200:201).json({budget});
}));
app.put('/api/budgets/:id',asyncRoute(async(req,res)=>{
  const p=failValidation(z.object({categoryId:z.string().min(1).nullable().optional(),amount:amountSchema.optional(),currency:currencySchema.optional(),period:z.enum(['monthly','weekly']).optional(),startOn:z.coerce.date().optional()}),req.body);
  if('error'in p)return res.status(400).json({error:'Invalid budget.',details:p.error});
  const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid budget id.'});
  const existing=await prisma.budget.findFirst({where:{id:id.data,userId:req.userId!}});if(!existing)return res.status(404).json({error:'Budget not found.'});
  if(p.data.categoryId&&!await prisma.category.findFirst({where:{id:p.data.categoryId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your categories.'});
  const startOn=p.data.startOn?new Date(p.data.startOn):existing.startOn;startOn.setHours(0,0,0,0);
  if((p.data.period||existing.period)==='monthly')startOn.setDate(1);
  const budget=await prisma.budget.update({where:{id:existing.id},data:{...p.data,startOn}});res.json({budget});
}));
app.delete('/api/budgets/:id',asyncRoute(async(req,res)=>{const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid budget id.'});const deleted=await prisma.budget.deleteMany({where:{id:id.data,userId:req.userId!}});if(!deleted.count)return res.status(404).json({error:'Budget not found.'});res.status(204).end();}));
app.get('/api/recurring',asyncRoute(async(req,res)=>{const recurring=await prisma.recurringRule.findMany({where:{userId:req.userId!},include:{category:true},orderBy:{nextRun:'asc'}});res.json({recurring:recurring.map(r=>({...r,nextDate:r.nextRun,note:r.description}))});}));
app.post('/api/recurring',asyncRoute(async(req,res)=>{
  const p=failValidation(recurringSchema,req.body);if('error'in p)return res.status(400).json({error:'Invalid recurring rule.',details:p.error});
  if(p.data.categoryId&&!await prisma.category.findFirst({where:{id:p.data.categoryId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your categories.'});
  const user=await prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}});const nextRun=p.data.nextRun;const frequency=p.data.frequency;const pattern=p.data.pattern||`${frequency}:${frequency==='monthly'?nextRun.getDate():frequency==='yearly'?`${nextRun.getMonth()+1}-${nextRun.getDate()}`:nextRun.getDay()}`;
  const {nextRun:run,...data}=p.data;const recurring=await prisma.recurringRule.create({data:{...data,pattern,nextRun:run,userId:req.userId!,currency:p.data.currency||user?.currency||'INR'},include:{category:true}});res.status(201).json({recurring:{...recurring,nextDate:recurring.nextRun,note:recurring.description}});
}));
app.put('/api/recurring/:id',asyncRoute(async(req,res)=>{
  const p=failValidation(recurringSchema.partial().extend({active:z.boolean().optional()}),req.body);if('error'in p)return res.status(400).json({error:'Invalid recurring rule.',details:p.error});
  const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid recurring id.'});
  if(p.data.categoryId&&!await prisma.category.findFirst({where:{id:p.data.categoryId,userId:req.userId!}}))return res.status(400).json({error:'Choose one of your categories.'});
  const existing=await prisma.recurringRule.findFirst({where:{id:id.data,userId:req.userId!}});if(!existing)return res.status(404).json({error:'Recurring rule not found.'});
  const {nextRun,...data}=p.data;const updated=await prisma.recurringRule.update({where:{id:id.data},data:{...data,...(nextRun?{nextRun}:{}),...(p.data.frequency&&!p.data.pattern?{pattern:`${p.data.frequency}:${new Date(nextRun||existing.nextRun).getDate()}`}:{})},include:{category:true}});res.json({recurring:{...updated,nextDate:updated.nextRun,note:updated.description}});
}));
app.delete('/api/recurring/:id',asyncRoute(async(req,res)=>{const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid recurring id.'});const result=await prisma.recurringRule.deleteMany({where:{id:id.data,userId:req.userId!}});if(!result.count)return res.status(404).json({error:'Recurring rule not found.'});res.status(204).end();}));
app.get('/api/notifications',asyncRoute(async(req,res)=>{const notifications=await prisma.notification.findMany({where:{userId:req.userId!},orderBy:{createdAt:'desc'},take:30});res.json({notifications,unread:notifications.filter(n=>!n.readAt).length});}));
app.patch('/api/notifications/:id/read',asyncRoute(async(req,res)=>{const id=idParam.safeParse(req.params.id);if(!id.success)return res.status(400).json({error:'Invalid notification id.'});const result=await prisma.notification.updateMany({where:{id:id.data,userId:req.userId!,readAt:null},data:{readAt:new Date()}});if(!result.count)return res.status(404).json({error:'Notification not found.'});res.json({ok:true});}));
app.get('/api/reports/cashflow',asyncRoute(async(req,res)=>{
  const parsed=z.object({months:z.coerce.number().int().min(1).max(12).default(6)}).safeParse(req.query);if(!parsed.success)return res.status(400).json({error:'Months must be between 1 and 12.'});
  const count=parsed.data.months,now=new Date(),first=new Date(now.getFullYear(),now.getMonth()-count+1,1);
  const transactions=await prisma.transaction.findMany({where:{userId:req.userId!,date:{gte:first,lt:new Date(now.getFullYear(),now.getMonth()+1,1)}},select:{date:true,amountBase:true}});
  const totals=new Map<string,{income:number;expenses:number}>();
  for(let i=0;i<count;i++){const d=new Date(first.getFullYear(),first.getMonth()+i,1),key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;totals.set(key,{income:0,expenses:0});}
  for(const t of transactions){const key=`${t.date.getFullYear()}-${String(t.date.getMonth()+1).padStart(2,'0')}`,entry=totals.get(key);if(!entry)continue;const amount=Number(t.amountBase);if(amount<0)entry.income+=Math.abs(amount);else entry.expenses+=amount;}
  res.json({items:[...totals].map(([month,values])=>({month,label:new Date(`${month}-01T00:00:00`).toLocaleDateString('en',{month:'short'}),...values}))});
}));
app.get('/api/reports/summary',asyncRoute(async(req,res)=>{
  const range=z.object({from:dateSchema.optional(),to:dateSchema.optional()}).safeParse(req.query);if(!range.success)return res.status(400).json({error:'Invalid date range.'});
  const now=new Date(),from=range.data.from||new Date(now.getFullYear(),now.getMonth(),1),to=range.data.to||new Date(now.getFullYear(),now.getMonth()+1,1);
  const [transactions,user]=await Promise.all([prisma.transaction.findMany({where:{userId:req.userId!,date:{gte:from,lt:to}},include:{category:true,account:true},orderBy:{date:'asc'}}),prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}})]);
  const income=transactions.filter(t=>Number(t.amountBase)<0).reduce((n,t)=>n+Math.abs(Number(t.amountBase)),0),expenses=transactions.filter(t=>Number(t.amountBase)>0).reduce((n,t)=>n+Number(t.amountBase),0);
  const categoryTotals=new Map<string,{category:typeof transactions[number]['category'];amount:number}>();
  for(const t of transactions.filter(x=>Number(x.amountBase)>0)){const key=t.categoryId||'uncategorized',entry=categoryTotals.get(key)||{category:t.category,amount:0};entry.amount+=Number(t.amountBase);categoryTotals.set(key,entry);}
  const [budgets,allExpenses]=await Promise.all([
    prisma.budget.findMany({where:{userId:req.userId!,startOn:{lte:now}},include:{category:true},orderBy:{startOn:'desc'}}),
    prisma.transaction.findMany({where:{userId:req.userId!,date:{lte:now},amountBase:{gt:0}},select:{categoryId:true,amountBase:true,date:true}})
  ]);
  const seen=new Set<string>(),active=budgets.filter(b=>{const end=new Date(b.startOn);if(b.period==='weekly')end.setDate(end.getDate()+7);else end.setMonth(end.getMonth()+1);const key=`${b.categoryId||'all'}:${b.period}`;if(end<=now||seen.has(key))return false;seen.add(key);return true;});
  const burnItems=await Promise.all(active.map(async b=>{const end=new Date(b.startOn);if(b.period==='weekly')end.setDate(end.getDate()+7);else end.setMonth(end.getMonth()+1);const spentBase=allExpenses.filter(t=>(!b.categoryId||t.categoryId===b.categoryId)&&t.date>=b.startOn&&t.date<end).reduce((sum,t)=>sum+Number(t.amountBase),0),budgetBase=await amountInBase(Number(b.amount),b.currency,user?.currency||'INR');return {categoryId:b.categoryId,category:b.category,period:b.period,budget:budgetBase,spent:spentBase};}));
  const budgeted=burnItems.reduce((sum,b)=>sum+b.budget,0),spent=burnItems.reduce((sum,b)=>sum+b.spent,0);
  res.json({from,to,currency:user?.currency||'INR',income,expenses,monthIncome:income,monthSpend:expenses,net:income-expenses,transactionCount:transactions.length,categories:[...categoryTotals.values()].sort((a,b)=>b.amount-a.amount),budgetBurn:{budgeted,spent,remaining:budgeted-spent,percent:budgeted?spent/budgeted*100:0,categories:burnItems},transactions:transactions.map(t=>({...t,note:t.description}))});
}));
app.put('/api/auth/preferences',asyncRoute(async(req,res)=>{
  const p=failValidation(z.object({currency:currencySchema}),req.body);if('error'in p)return res.status(400).json({error:'Currency must be a three-letter code.'});
  const user=await prisma.user.findUnique({where:{id:req.userId!},select:{currency:true}});if(!user)return res.status(404).json({error:'Account not found.'});
  if(user.currency!==p.data.currency){
    const transactions=await prisma.transaction.findMany({where:{userId:req.userId!},select:{id:true,amount:true,currency:true}});
    const converted=await Promise.all(transactions.map(async t=>({id:t.id,amountBase:await amountInBase(Number(t.amount),t.currency,p.data.currency)})));
    await prisma.$transaction(converted.map(t=>prisma.transaction.update({where:{id:t.id},data:{amountBase:t.amountBase,baseCurrency:p.data.currency}})));
  }
  const updated=await prisma.user.update({where:{id:req.userId!},data:{currency:p.data.currency},select:{id:true,name:true,email:true,currency:true}});res.json({user:updated});
}));
app.post('/api/receipts/ocr-stub',asyncRoute(async(req,res)=>{const p=failValidation(z.object({filename:z.string().max(255).optional(),mimeType:z.string().max(100).optional()}),req.body);if('error'in p)return res.status(400).json({error:'Invalid receipt details.'});res.json({status:'stub',message:'Receipt received. Connect an OCR provider to extract merchant, amount, and date.',suggestion:{merchant:p.data.filename?.replace(/\.[^.]+$/,'').replace(/[-_]/g,' ')||'',amount:null,currency:'USD',date:new Date().toISOString().slice(0,10)}});}));
app.get('/api/reports/rates',asyncRoute(async(req,res)=>{const p=z.object({base:currencySchema.default('INR')}).safeParse(req.query);if(!p.success)return res.status(400).json({error:'Invalid base currency.'});const rates=await getRates(p.data.base);res.json({base:p.data.base,rates,updatedAt:new Date(rateCache?.at||Date.now()).toISOString(),provider:rateCache?.provider||'fallback'});}));
app.use((err:unknown,_req:Request,res:Response,_next:NextFunction)=>{
  if(res.headersSent)return;
  if(err instanceof multer.MulterError)return res.status(err.code==='LIMIT_FILE_SIZE'?413:400).json({error:err.code==='LIMIT_FILE_SIZE'?'Upload is too large.':'Upload could not be processed.'});
  if(err instanceof z.ZodError)return res.status(400).json({error:'Invalid request.',details:err.flatten()});
  if(err instanceof SyntaxError&&'body' in err)return res.status(400).json({error:'Malformed JSON request.'});
  if(err instanceof Prisma.PrismaClientKnownRequestError&&err.code==='P2002')return res.status(409).json({error:'That record already exists.'});
  console.error(err);
  res.status(500).json({error:'Something went wrong. Please try again.'});
});

if(process.env.NODE_ENV!=='test')app.listen(PORT,'0.0.0.0',()=>console.log(`Daymark API listening on http://localhost:${PORT}`));
export default app;

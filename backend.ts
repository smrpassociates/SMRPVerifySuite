import {createClient,type SupabaseClient} from '@supabase/supabase-js';
const url=import.meta.env.VITE_SUPABASE_URL as string|undefined;const anon=import.meta.env.VITE_SUPABASE_ANON_KEY as string|undefined;
export const isProduction=Boolean(url&&anon&&!url.includes('YOUR-PROJECT'));
export const allowedDomain=((import.meta.env.VITE_ALLOWED_EMAIL_DOMAIN as string|undefined)||'').toLowerCase();
export const supabase:SupabaseClient|null=isProduction?createClient(url!,anon!):null;
// Live mode: data lives in Supabase tables defined in supabase/migrations/001_schema.sql.
// The UI state shape maps 1:1 to engagements (incl. report_date_type, engagement
// control + sampling columns)/records (selected_for_verification)/partner_signatories/
// client_confirmations/management_actions/team_attendance/third_party_confirmations/audit_log.
// Partner PIN hashes are never selected by the client in live mode; signing goes through the
// sign_report() RPC which verifies the PIN server-side (see migration). Forgot-PIN uses
// Supabase Auth email OTP to the partner's registered email, then reset_partner_pin() RPC.
export async function signInGoogle(){if(!supabase)throw new Error('Demo mode');return supabase.auth.signInWithOAuth({provider:'google',options:{redirectTo:location.origin}});}
export async function signInEmail(email:string){if(!supabase)throw new Error('Demo mode');if(allowedDomain&&!email.toLowerCase().endsWith('@'+allowedDomain))throw new Error('Use your firm email (@'+allowedDomain+')');return supabase.auth.signInWithOtp({email,options:{emailRedirectTo:location.origin}});}
export async function rpcSignReport(engagementId:string,pin:string,udin:string){if(!supabase)throw new Error('Demo mode');const{data,error}=await supabase.rpc('sign_report',{p_engagement:engagementId,p_pin:pin,p_udin:udin});if(error)throw error;return data;}
export async function rpcResetPinRequest(email:string){if(!supabase)throw new Error('Demo mode');return supabase.auth.signInWithOtp({email,options:{emailRedirectTo:location.origin+'/?pin-reset=1'}});}
// Firm layer (live mode): assigned access + templates + retention are
// enforced by RLS/RPCs in supabase/migrations (section 15 / 002).
// Admin/partner broad; reviewer/verifier/viewer only engagement_members
// assignments. Analytics queries (engagement_summary view, security_invoker)
// therefore only ever return accessible engagements.
export async function fetchEngagementMembers(engagementId:string){
 if(!supabase)throw new Error('Demo mode');
 const{data,error}=await supabase.from('engagement_members')
  .select('id,engagement_id,profile_id,role,assigned_by,created_at')
  .eq('engagement_id',engagementId);
 if(error)throw error;return data;}
export async function assignEngagementMember(engagementId:string,profileId:string,role:string){
 if(!supabase)throw new Error('Demo mode');
 const{data,error}=await supabase.from('engagement_members')
  .upsert({engagement_id:engagementId,profile_id:profileId,role},
   {onConflict:'engagement_id,profile_id'}).select();
 if(error)throw error;return data;}
export async function fetchReportTemplates(){
 if(!supabase)throw new Error('Demo mode');
 const{data,error}=await supabase.from('report_templates')
  .select('id,module,scope,methodology,limitations,remarks,updated_by,updated_at');
 if(error)throw error;return data;}
export async function updateReportTemplate(module:string,wording:{scope:string;methodology:string;limitations:string;remarks:string}){
 if(!supabase)throw new Error('Demo mode');
 // RLS: partner/admin only. DB trigger invalidates signed reports of the module.
 const{data,error}=await supabase.from('report_templates')
  .update(wording).eq('module',module).select();
 if(error)throw error;return data;}
export async function rpcDeleteEngagementRetention(engagementId:string,reason:string){
 if(!supabase)throw new Error('Demo mode');
 const{data,error}=await supabase.rpc('delete_engagement_retention',
  {p_engagement:engagementId,p_reason:reason});
 if(error)throw error;return data;}
export async function fetchFirmAnalytics(){
 if(!supabase)throw new Error('Demo mode');
 const{data,error}=await supabase.from('engagement_summary').select('*');
 if(error)throw error;return data;}

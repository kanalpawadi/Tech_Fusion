// Supabase connection for student accounts and the admin panel.
// Fill these in from Supabase: Dashboard → Project Settings → API.
//   url     = "Project URL"
//   anonKey = "anon public" key (Supabase calls it "publishable"). It is safe to put in a website:
//             the database rules in supabase/schema.sql decide what each user may read or change.
// Never put the "service_role" / "secret" key here.
window.TF_SUPABASE = {
  url: 'https://vlnirzswxstxujqaaksr.supabase.co',
  anonKey: 'sb_publishable_ngJc4NxAc7-4p1BYPJzVcw_XfbY6eAl',
};

// "Pay by UPI" box in My Projects (QR code + button for GPay / PhonePe / Paytm).
// Put the business UPI ID here, e.g. 'techfusion@okaxis'. Leave it empty to hide the box.
// Payments still appear for the student only after an admin records them in the admin panel.
window.TF_PAYMENT = {
  upiId: '',
  payeeName: 'Tech Fusion',
};

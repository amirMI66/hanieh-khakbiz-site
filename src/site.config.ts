// ─────────────────────────────────────────────────────────────
//  Business details used across the website.
//  Edit this file when any of these change, then redeploy.
//  (Settings for the email and booking system live in wrangler.jsonc.)
// ─────────────────────────────────────────────────────────────

export const SITE = {
  url: 'https://haniehkhakbiz.ca',            // TODO: final domain
  name: 'Hanieh Khakbiz',
  jobTitle: 'Licensed Life Insurance Agent',  // keep WFG-approved wording
  phone: '(604) 363-3644',                    // office
  phoneHref: '+16043633644',
  mobile: '(778) 997-0962',
  mobileHref: '+17789970962',
  email: 'contact@haniehkhakbiz.ca',          // TODO: final domain
  licenceBC: '',                                         // TODO: Insurance Council of BC
  licenceON: '',                                         // TODO: FSRA Ontario
  agency: 'World Financial Group Insurance Agency of Canada Inc.',
  // Profiles that belong to her (Google Business Profile, LinkedIn…). Used in schema `sameAs`.
  sameAs: [] as string[],                     // TODO: e.g. ['https://www.linkedin.com/in/…']
  wfgDisclaimer: '',                          // TODO: WFG's required disclaimer, word for word (shows on the privacy page when filled in)

  // Her Calendly booking page, e.g. 'https://calendly.com/hanieh-khakbiz/30min'
  calendlyUrl: 'https://calendly.com/hanieh-khakbiz/30min',
  callLength: '30-minute',

  // Google Business Profile. Find the Place ID at
  // https://developers.google.com/maps/documentation/places/web-service/place-id
  googlePlaceId: '',                          // TODO: e.g. 'ChIJ...'
  // Leave these two empty to build them from the Place ID automatically.
  googleReviewsUrl: '',                       // link to her reviews on Google
  googleWriteReviewUrl: 'https://g.page/r/Cd5IIU4QMFBcEBM/review',

  // Cloudflare Turnstile site key (public). The test key below always passes;
  // replace it with the real one from the Cloudflare dashboard before launch.
  turnstileSiteKey: '1x00000000000000000000AA',

  address: {
    street: '1075 West Georgia Street, Suite 2650',
    city: 'Vancouver',
    region: 'BC',
    postal: 'V6E 3C9',
    country: 'CA',
    lat: 49.2862,
    lng: -123.1205,
  },
  hours: [
    { days: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'], opens: '09:00', closes: '19:00' },
    { days: ['Saturday'], opens: '09:00', closes: '13:00' },
  ],
};

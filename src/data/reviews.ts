// ─────────────────────────────────────────────────────────────
//  Google reviews shown on the home page.
//  Copied from Hanieh's Google Business Profile (December 2026).
//  Keep the wording as the client wrote it. Names are shortened to
//  first name + initial. Add new ones at the top, then redeploy.
// ─────────────────────────────────────────────────────────────

export interface Review {
  name: string;
  rating: 1 | 2 | 3 | 4 | 5;
  text: string;
  date: string;
  lang?: 'en' | 'fa';
}

export const REVIEWS: Review[] = [
  {
    name: 'S.J.',
    rating: 5,
    date: 'November 2026',
    text: 'I had a wonderful experience working with Hanieh. She is knowledgeable, professional, patient, and genuinely cares about her clients. She takes the time to explain things clearly, answer questions, and make sure you feel comfortable and confident with your financial decisions. I truly appreciate her guidance, honesty, and dedication. I highly recommend her services to anyone looking for a trustworthy and reliable financial advisor!',
  },
  {
    name: 'Jasmine G.',
    rating: 5,
    date: 'November 2026',
    text: "I've had such a wonderful experience working with Hanieh, my financial advisor. She genuinely care, takes the time to understand my needs, and always makes me feel comfortable and confident in my financial decisions. Her honesty, patience, and personal attention mean so much. I'm truly grateful for their guidance and would highly recommend her to anyone looking for someone they can trust!",
  },
  {
    name: 'Bella Terra Craft',
    rating: 5,
    date: 'December 2026',
    text: "I've had a wonderful experience working with Hanieh Khakbiz as my financial advisor. I truly appreciate her professionalism, consistent follow-ups, regular communication, and willingness to schedule meetings whenever needed. She takes the time to answer all my questions, and if she doesn't have an immediate answer, she always follows up to make sure I receive the information I need.\nWhat I appreciate most is knowing that she genuinely cares about my personal financial goals and has my best interests at heart. It's incredibly reassuring to have a financial advisor who is so attentive, supportive, and dedicated. I'm very happy to be working with her and would highly recommend her to anyone looking for a trustworthy and caring financial advisor.",
  },
  {
    name: 'Tara',
    rating: 5,
    date: 'November 2026',
    text: "I'm so happy with Hani's guidance and support as my financial advisor! Thanks to her, I now have an investment savings plan and critical illness insurance, which give me peace of mind knowing I'm better prepared for the future and life's unexpected challenges. She's knowledgeable, patient, and genuinely cares about her clients. Highly recommend her!",
  },
  {
    name: 'Alireza A.',
    rating: 5,
    date: 'November 2026',
    text: 'Hanieh is incredibly patient and knowledgeable. She takes the time to explain everything clearly and makes sure you understand all your options. With her guidance, we were able to make great decisions about managing my income, RRSP, and investments. I really appreciate her support and highly recommend her.',
  },
  {
    name: 'Maryam A.',
    rating: 5,
    date: 'November 2026',
    text: "Hanieh was absolutely amazing! She took the time to explain everything thoroughly, answered all my questions and helped me understand my options\nTogether we went through everything and chose the best option for my needs. I'm honestly so happy with my decision and couldn't be more satisfied with the experience\nI really appreciate her time, patience and professionalism. Highly recommend her:)",
  },
  {
    name: 'Zahra V.',
    rating: 5,
    date: 'November 2026',
    text: 'She is very patient and takes the time during each meeting to explain different types of accounts and investment options in a clear and helpful way. She provides detailed and useful information, making it easier to understand different financial options and make informed decisions. I really appreciate her patience, knowledge, and guidance.',
  },
  {
    name: 'Sara Z.',
    rating: 5,
    date: 'November 2026',
    text: 'Haniyeh is one of a kind. I have my best experience with her. She is professional and the accounts she opened for me is well managed. Her commitment to my financial growth is remarkable. Her knowledge of all financial products and insurances is another positive point. If you are looking for someone professional knowledgeable and caring, she is the one to go to.',
  },
];

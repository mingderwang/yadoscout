import type { City } from "./domain.ts"

export interface Property {
  code: string
  name: string
  lat: number
  lng: number
  group: string // 489pro group id used in /api/searchPlanList/?g=
}

// 489pro-x is a direct-booking engine for individual ryokan/hotels — there is
// no city index. This directory maps cities to the properties we know by slug.
// Add codes by opening https://www.489pro-x.com/en/s/{code}/search/ in a browser,
// or search Google with site:489pro-x.com/en/s/ <city> hotel.
// Availability varies by date — 0 plans means sold out, not a bad code.
// Coordinates are approximate (hotel street / station / airport terminal).
export const PROPERTIES_489PRO: Record<typeof City.Type, Array<Property>> = {
  tokyo: [
    { code: "gofuku", name: "Yaesu Terminal Hotel", lat: 35.6815715, lng: 139.7711384, group: "s" },
    { code: "shinjuku", name: "Hotel Balian Resort Shinjuku Honten", lat: 35.6902156, lng: 139.6996243, group: "baliangroup" },
    { code: "pb-higashi-shinjuku", name: "Hotel Petit Bali Higashi Shinjuku", lat: 35.6902156, lng: 139.6996243, group: "baliangroup" },
    { code: "shinjuku-glamping", name: "Hotel BaliAn Resort Shinjuku Glamping", lat: 35.6902156, lng: 139.6996243, group: "baliangroup" },
    { code: "pb-shinjuku-sanchome", name: "Hotel Petit Bali Forest Shinjuku-sanchoume", lat: 35.6902156, lng: 139.6996243, group: "baliangroup" },
    { code: "shinjuku-forest", name: "Hotel BaliAn Resort Shinjuku Forest", lat: 35.6902156, lng: 139.6996243, group: "baliangroup" },
    { code: "ikebukuro-forest", name: "Hotel BaliAn Resort Forest Ikebukuro", lat: 35.7314408, lng: 139.7098838, group: "baliangroup" },
    { code: "housejp", name: "House Ikebukuro", lat: 35.7314408, lng: 139.7098838, group: "s" }
  ],
  osaka: [
    { code: "sobialnamba", name: "Hotel Sobial Namba Daikokucho", lat: 34.6562416, lng: 135.4978675, group: "noblesse-g" },
    { code: "namba", name: "HOTEL K6 Osaka Namba", lat: 34.6636625, lng: 135.5017751, group: "s" },
    { code: "shinsaibashi", name: "Hotel Balian Resort Namba Shinsaibashi", lat: 34.6753751, lng: 135.4992026, group: "baliangroup" }
  ],
  kyoto: [
    { code: "akekurekyoto", name: "AKEKURE KYOTO SHIRAKAWA", lat: 35.0105803, lng: 135.7817732, group: "s" },
    { code: "soyo-ne-kyoto-sanjo", name: "soyo-ne kyoto sanjo", lat: 35.0037854, lng: 135.7677487, group: "s" },
    { code: "hirobun", name: "Ryoriryokan Hirobu", lat: 35.1225862, lng: 135.76425, group: "s" }
  ],
  sapporo: [
    { code: "relief-sapporo", name: "Hotel Relief Sapporo Susukino", lat: 43.0509, lng: 141.3555, group: "s" },
    { code: "air-terminal-hotel", name: "Air Terminal Hotel", lat: 42.6981, lng: 141.6924, group: "s" },
    { code: "noboribetsu-grand-hotel", name: "Noboribetsu Grand Hotel", lat: 42.4948853, lng: 141.1436714, group: "s" },
    { code: "kangetsuen", name: "Kangetsuen (Tokachigawa Onsen)", lat: 42.9329621, lng: 143.2961483, group: "s" },
    { code: "mzn", name: "Mizno Hotel (Furano)", lat: 43.3469008, lng: 142.3916593, group: "s" }
  ],
  fukuoka: [
    { code: "halrotto-fukuokahakata", name: "Hotel Halrotto Fukuoka Hakata", lat: 33.5878, lng: 130.4251, group: "s" },
    { code: "hoteleclairhakata", name: "Hotel Eclair Hakata", lat: 33.5900413, lng: 130.4199026, group: "s" }
  ],
  nagoya: [
    { code: "anshinoyado-nagoya", name: "Anshin oyado Nagoya (Sakae)", lat: 35.1700033, lng: 136.9037693, group: "anshinoyado" },
    { code: "0565356611", name: "MEITETSU Toyota Hotel", lat: 35.0872369, lng: 137.1562178, group: "s" },
    { code: "arcriche-toyohashi", name: "Hotel Arcriche Toyohashi", lat: 34.7926327, lng: 137.3401521, group: "s" },
    { code: "atinnhotel", name: "At Inn Hotel Toyotashi Station", lat: 34.7626409, lng: 137.3812062, group: "s" }
  ],
  sendai: [
    { code: "zaoshikinohotel", name: "Zao Shiki no Hotel", lat: 38.113246, lng: 140.53776, group: "s" },
    { code: "chikusenso", name: "Chikusenso Onsen (Zao)", lat: 38.113246, lng: 140.53776, group: "s" }
  ],
  hiroshima: [
    { code: "hh-morris", name: "Higashi Hiroshima Green Hotel Morris", lat: 34.4162727, lng: 132.736166, group: "ghmorris" }
  ],
  naha: [
    { code: "victoriahotel", name: "Victoria Hotel (Naha)", lat: 26.2201047, lng: 127.6759668, group: "003" }
  ],
  kagoshima: [
    { code: "46000028", name: "Aubegio Kirishima Kanko Hotel", lat: 31.8583681, lng: 130.8711265, group: "s" }
  ],
  kumamoto: [
    { code: "workershotel-kumamotoozu", name: "Workershotel Kumamoto Ozu", lat: 32.8780387, lng: 130.8686119, group: "workershotel" }
  ],
  toyama: [
    { code: "toyama-kintarouonsen", name: "Hokuriku Toyama Kintaro Onsen Hotel", lat: 36.7008462, lng: 137.2128647, group: "s" }
  ]
}

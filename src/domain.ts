import { Schema } from "effect"

export const Source = Schema.Literals(["489pro"])
export type Source = typeof Source.Type

export const City = Schema.Literals(["tokyo", "osaka", "kyoto", "sapporo", "fukuoka", "nagoya", "sendai", "hiroshima", "naha", "kagoshima", "kumamoto", "toyama"])
export type City = typeof City.Type

export const SearchQuery = Schema.Struct({
  city: City,
  checkIn: Schema.String, // YYYY-MM-DD
  checkOut: Schema.optional(Schema.String),
  nights: Schema.optional(Schema.Number),
  guests: Schema.optional(Schema.Number),
  smoking: Schema.optional(Schema.String),
  maxPrice: Schema.optional(Schema.Number),
  source: Schema.optional(Source),
  force: Schema.optional(Schema.Boolean)
})
export type SearchQuery = typeof SearchQuery.Type

export const HotelPrice = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  city: City,
  checkIn: Schema.String,
  nights: Schema.Number,
  pricePerNightJPY: Schema.Number,
  totalJPY: Schema.Number,
  source: Source,
  url: Schema.String,
  goodDeal: Schema.Boolean,
  planName: Schema.optional(Schema.String),
  lat: Schema.optional(Schema.Number),
  lng: Schema.optional(Schema.Number)
})
export type HotelPrice = typeof HotelPrice.Type

export const SourceStatus = Schema.Struct({
  source: Source,
  status: Schema.Literals(["ok", "blocked", "error", "no-properties"]),
  detail: Schema.String
})
export type SourceStatus = typeof SourceStatus.Type

export const SearchResult = Schema.Struct({
  city: City,
  checkIn: Schema.String,
  checkOut: Schema.String,
  nights: Schema.Number,
  best: Schema.Array(HotelPrice),
  avgPerNightJPY: Schema.Number,
  sources: Schema.Array(SourceStatus),
  cached: Schema.Boolean,
  fetchedAt: Schema.String,
  note: Schema.String
})
export type SearchResult = typeof SearchResult.Type

export const DayPrice = Schema.Struct({
  checkIn: Schema.String,
  pricePerNightJPY: Schema.Number, // 0 = no availability
  totalJPY: Schema.Number
})
export type DayPrice = typeof DayPrice.Type

export const HotelHistory = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  city: City,
  url: Schema.String,
  lat: Schema.optional(Schema.Number),
  lng: Schema.optional(Schema.Number),
  days: Schema.Array(DayPrice)
})
export type HotelHistory = typeof HotelHistory.Type

export const HistoryResult = Schema.Struct({
  city: City,
  nights: Schema.Number,
  hotels: Schema.Array(HotelHistory),
  cached: Schema.Boolean,
  fetchedAt: Schema.String
})
export type HistoryResult = typeof HistoryResult.Type

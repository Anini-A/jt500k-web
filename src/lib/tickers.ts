// Wealthsimple's physically-backed gold position uses symbol "GOLD" in CAD
// and measures quantity in troy ounces. Appending ".TO" hits an unrelated TSX
// penny stock (GOLD.TO), pricing ~$500 of bullion at ~$0.07.
export const isSpotGold = (symbol: string, currency: string) =>
  symbol === 'GOLD' && currency === 'CAD'

// Yahoo Finance ticker for a holding.
// - GOLD (CAD) -> GC=F (COMEX Gold futures in USD/troy oz; caller converts USD->CAD)
// - USD equities -> symbol as-is
// - CAD TSX equities -> share-class dot to dash + ".TO"
export function yahooTicker(symbol: string, currency: string): string {
  if (isSpotGold(symbol, currency)) return 'GC=F'
  if (currency === 'USD') return symbol
  return symbol.replace(/\./g, '-') + '.TO'
}

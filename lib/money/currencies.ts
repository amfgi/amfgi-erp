/** Currency codes with their decimal places and the words used when an amount is written out. */

export const FALLBACK_CURRENCY = 'AED';

/** code | name | main unit in words | small unit in words */
const TABLE = `
AED|UAE Dirham|Dirhams|Fils
AFN|Afghan Afghani|Afghanis|Puls
ALL|Albanian Lek|Lek|Qindarka
AMD|Armenian Dram|Drams|Luma
AOA|Angolan Kwanza|Kwanzas|Centimos
ARS|Argentine Peso|Argentine Pesos|Centavos
AUD|Australian Dollar|Australian Dollars|Cents
AWG|Aruban Florin|Florins|Cents
AZN|Azerbaijani Manat|Manats|Qapik
BAM|Bosnia-Herzegovina Convertible Mark|Convertible Marks|Fening
BBD|Barbados Dollar|Barbados Dollars|Cents
BDT|Bangladeshi Taka|Taka|Poisha
BHD|Bahraini Dinar|Bahraini Dinars|Fils
BIF|Burundian Franc|Burundian Francs|
BMD|Bermudian Dollar|Bermudian Dollars|Cents
BND|Brunei Dollar|Brunei Dollars|Sen
BOB|Bolivian Boliviano|Bolivianos|Centavos
BRL|Brazilian Real|Reais|Centavos
BSD|Bahamian Dollar|Bahamian Dollars|Cents
BTN|Bhutanese Ngultrum|Ngultrums|Chhertum
BWP|Botswana Pula|Pula|Thebe
BYN|Belarusian Ruble|Belarusian Rubles|Kopecks
BZD|Belize Dollar|Belize Dollars|Cents
CAD|Canadian Dollar|Canadian Dollars|Cents
CDF|Congolese Franc|Congolese Francs|Centimes
CHF|Swiss Franc|Swiss Francs|Rappen
CLP|Chilean Peso|Chilean Pesos|
CNY|Chinese Yuan|Yuan|Fen
COP|Colombian Peso|Colombian Pesos|Centavos
CRC|Costa Rican Colon|Colones|Centimos
CUP|Cuban Peso|Cuban Pesos|Centavos
CVE|Cape Verdean Escudo|Escudos|Centavos
CZK|Czech Koruna|Czech Koruna|Haleru
DJF|Djiboutian Franc|Djiboutian Francs|
DKK|Danish Krone|Danish Kroner|Ore
DOP|Dominican Peso|Dominican Pesos|Centavos
DZD|Algerian Dinar|Algerian Dinars|Centimes
EGP|Egyptian Pound|Egyptian Pounds|Piastres
ERN|Eritrean Nakfa|Nakfa|Cents
ETB|Ethiopian Birr|Birr|Santim
EUR|Euro|Euros|Cents
FJD|Fijian Dollar|Fijian Dollars|Cents
FKP|Falkland Islands Pound|Falkland Islands Pounds|Pence
GBP|British Pound|Pounds Sterling|Pence
GEL|Georgian Lari|Lari|Tetri
GHS|Ghanaian Cedi|Cedis|Pesewas
GIP|Gibraltar Pound|Gibraltar Pounds|Pence
GMD|Gambian Dalasi|Dalasis|Bututs
GNF|Guinean Franc|Guinean Francs|
GTQ|Guatemalan Quetzal|Quetzales|Centavos
GYD|Guyanese Dollar|Guyanese Dollars|Cents
HKD|Hong Kong Dollar|Hong Kong Dollars|Cents
HNL|Honduran Lempira|Lempiras|Centavos
HTG|Haitian Gourde|Gourdes|Centimes
HUF|Hungarian Forint|Forints|Filler
IDR|Indonesian Rupiah|Rupiah|Sen
ILS|Israeli New Shekel|New Shekels|Agorot
INR|Indian Rupee|Indian Rupees|Paise
IQD|Iraqi Dinar|Iraqi Dinars|Fils
IRR|Iranian Rial|Iranian Rials|Dinars
ISK|Icelandic Krona|Icelandic Kronur|
JMD|Jamaican Dollar|Jamaican Dollars|Cents
JOD|Jordanian Dinar|Jordanian Dinars|Fils
JPY|Japanese Yen|Yen|
KES|Kenyan Shilling|Kenyan Shillings|Cents
KGS|Kyrgyzstani Som|Som|Tyiyn
KHR|Cambodian Riel|Riels|Sen
KMF|Comorian Franc|Comorian Francs|
KPW|North Korean Won|North Korean Won|Chon
KRW|South Korean Won|Won|
KWD|Kuwaiti Dinar|Kuwaiti Dinars|Fils
KYD|Cayman Islands Dollar|Cayman Islands Dollars|Cents
KZT|Kazakhstani Tenge|Tenge|Tiyn
LAK|Lao Kip|Kip|Att
LBP|Lebanese Pound|Lebanese Pounds|Piastres
LKR|Sri Lankan Rupee|Sri Lankan Rupees|Cents
LRD|Liberian Dollar|Liberian Dollars|Cents
LSL|Lesotho Loti|Maloti|Lisente
LYD|Libyan Dinar|Libyan Dinars|Dirhams
MAD|Moroccan Dirham|Moroccan Dirhams|Centimes
MDL|Moldovan Leu|Moldovan Lei|Bani
MGA|Malagasy Ariary|Ariary|Iraimbilanja
MKD|Macedonian Denar|Denars|Deni
MMK|Myanmar Kyat|Kyats|Pyas
MNT|Mongolian Tugrik|Tugriks|Mongo
MOP|Macanese Pataca|Patacas|Avos
MRU|Mauritanian Ouguiya|Ouguiya|Khoums
MUR|Mauritian Rupee|Mauritian Rupees|Cents
MVR|Maldivian Rufiyaa|Rufiyaa|Laari
MWK|Malawian Kwacha|Malawian Kwacha|Tambala
MXN|Mexican Peso|Mexican Pesos|Centavos
MYR|Malaysian Ringgit|Ringgit|Sen
MZN|Mozambican Metical|Meticais|Centavos
NAD|Namibian Dollar|Namibian Dollars|Cents
NGN|Nigerian Naira|Naira|Kobo
NIO|Nicaraguan Cordoba|Cordobas|Centavos
NOK|Norwegian Krone|Norwegian Kroner|Ore
NPR|Nepalese Rupee|Nepalese Rupees|Paisa
NZD|New Zealand Dollar|New Zealand Dollars|Cents
OMR|Omani Rial|Omani Rials|Baisa
PAB|Panamanian Balboa|Balboas|Centesimos
PEN|Peruvian Sol|Soles|Centimos
PGK|Papua New Guinean Kina|Kina|Toea
PHP|Philippine Peso|Philippine Pesos|Centavos
PKR|Pakistani Rupee|Pakistani Rupees|Paisa
PLN|Polish Zloty|Zlotys|Groszy
PYG|Paraguayan Guarani|Guaranies|
QAR|Qatari Riyal|Qatari Riyals|Dirhams
RON|Romanian Leu|Romanian Lei|Bani
RSD|Serbian Dinar|Serbian Dinars|Para
RUB|Russian Ruble|Russian Rubles|Kopecks
RWF|Rwandan Franc|Rwandan Francs|
SAR|Saudi Riyal|Saudi Riyals|Halalas
SBD|Solomon Islands Dollar|Solomon Islands Dollars|Cents
SCR|Seychellois Rupee|Seychellois Rupees|Cents
SDG|Sudanese Pound|Sudanese Pounds|Piastres
SEK|Swedish Krona|Swedish Kronor|Ore
SGD|Singapore Dollar|Singapore Dollars|Cents
SHP|Saint Helena Pound|Saint Helena Pounds|Pence
SLE|Sierra Leonean Leone|Leones|Cents
SOS|Somali Shilling|Somali Shillings|Cents
SRD|Surinamese Dollar|Surinamese Dollars|Cents
SSP|South Sudanese Pound|South Sudanese Pounds|Piastres
STN|Sao Tome and Principe Dobra|Dobras|Centimos
SYP|Syrian Pound|Syrian Pounds|Piastres
SZL|Eswatini Lilangeni|Emalangeni|Cents
THB|Thai Baht|Baht|Satang
TJS|Tajikistani Somoni|Somoni|Dirams
TMT|Turkmenistani Manat|Manats|Tenge
TND|Tunisian Dinar|Tunisian Dinars|Millimes
TOP|Tongan Paanga|Paanga|Seniti
TRY|Turkish Lira|Turkish Lira|Kurus
TTD|Trinidad and Tobago Dollar|Trinidad and Tobago Dollars|Cents
TWD|New Taiwan Dollar|New Taiwan Dollars|Cents
TZS|Tanzanian Shilling|Tanzanian Shillings|Cents
UAH|Ukrainian Hryvnia|Hryvnias|Kopecks
UGX|Ugandan Shilling|Ugandan Shillings|
USD|US Dollar|US Dollars|Cents
UYU|Uruguayan Peso|Uruguayan Pesos|Centesimos
UZS|Uzbekistani Som|Som|Tiyin
VES|Venezuelan Bolivar|Bolivares|Centimos
VND|Vietnamese Dong|Dong|
VUV|Vanuatu Vatu|Vatu|
WST|Samoan Tala|Tala|Sene
XAF|Central African CFA Franc|CFA Francs|
XCD|East Caribbean Dollar|East Caribbean Dollars|Cents
XOF|West African CFA Franc|CFA Francs|
XPF|CFP Franc|CFP Francs|
YER|Yemeni Rial|Yemeni Rials|Fils
ZAR|South African Rand|Rand|Cents
ZMW|Zambian Kwacha|Zambian Kwacha|Ngwee
`;

const THREE_DECIMALS = new Set(['BHD', 'IQD', 'JOD', 'KWD', 'LYD', 'OMR', 'TND']);
const NO_DECIMALS = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'ISK', 'JPY', 'KMF', 'KRW', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);

export type Currency = { code: string; name: string; decimals: number; units: string; subunits: string };

export const CURRENCIES: Currency[] = TABLE.trim().split('\n').map((line) => {
  const [code, name, units, subunits = ''] = line.split('|');
  return { code, name, units, subunits, decimals: THREE_DECIMALS.has(code) ? 3 : NO_DECIMALS.has(code) ? 0 : 2 };
});

const BY_CODE = new Map(CURRENCIES.map((currency) => [currency.code, currency]));

export function findCurrency(code: string | null | undefined): Currency | null {
  return BY_CODE.get((code ?? '').trim().toUpperCase()) ?? null;
}

export function currencyDecimals(code: string | null | undefined): number {
  return findCurrency(code)?.decimals ?? 2;
}

/** The accounts keep 2 decimal places, so a company's default currency has to be one with 2. */
export const DEFAULT_CURRENCY_CHOICES = CURRENCIES.filter((currency) => currency.decimals === 2);

/** "AED 1,234.50". A 3 decimal currency shows 3 places, one without decimals shows none. */
export function formatCurrencyAmount(value: number, code: string): string {
  const decimals = currencyDecimals(code);
  return `${code} ${value.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
}

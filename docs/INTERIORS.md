# Interiors

Ten buildings in Harbor Vale have rooms you can walk into. Each one is modelled on a real kind of
place in and around Bhiwadi, and it is furnished from what those places look like in photos,
listings and articles (sources at the end). Everything is built in code from boxes, cylinders
and canvas textures: there are no third-party models or photos in the game.

## How to use them

- Walk up to a front door (it has a small canopy and a lamp). The prompt **E Enter …** appears on
  the step. Press **E**.
- Inside, walk back to the door you came in by and press **E** to leave.
- Doors are locked while you are wanted by the police.
- Some rooms have things to use: sleep in Mara's bed (saves the game and skips to 8 am), eat at
  the dhaba (₹60, heals), drink chai (₹10), buy first aid at the chemist (₹50, heals).

## The rooms

| Room | Outside it is | Modelled on | What is in it |
|---|---|---|---|
| Flat 704, Greenview Towers, UIT Sector 9 | apartment | A 2BHK of about 900 sq ft in a Bhiwadi housing society (Ashiana, Omaxe) | Vitrified tile floor, L-shaped sofa, TV unit, dining table for four, open kitchen with a two-burner stove and LPG cylinder, pooja shelf, split AC, balcony window, Mara's bedroom with bed, almirah, study desk and her case board |
| Highway Dhaba, NH-919 | diner | NH-48 truck-stop dhabas | Charpais and steel tables, a clay tandoor with a flickering glow, an open kitchen, truck art ("HORN OK PLEASE"), a menu board |
| Quinn & Co. Couriers | depot | A small courier franchise office | Counter, parcel racks along the back, sorting table with parcels, Juno's dispatch desk with two screens and a route board |
| Bhiwadi Police Station | policeHQ | A town thana front office | Duty officer's desk with the general diary register and a wireless set, public benches, a notice board (112, 1930, 1091), the SHO's glass cabin, file bundles in red cloth, a barred lockup, CCTV monitor |
| Saltmarket shed | warehouse | RIICO industrial-area warehouses | Concrete floor with painted aisle lines, blue-and-orange pallet racking with crates and sacks, the loose crates from Chapter 2, a forklift, a roller shutter at the dock, a site office, roof trusses and skylights |
| Kirana store, Bhagat Singh Colony | market | A neighbourhood general store | A counter across the shop with the owner behind it, covered grain bins in front, packed goods on the wall shelves, strips of snack sachets hanging from the ceiling, a cold-drinks fridge, sacks |
| Chai Corner, Kamal Chowk | bistro | A tea stall with benches | Counter with a gas stove and brass kettle, glass jars of biscuits, cutting-chai glasses, a menu board, benches with steel tables, a ceiling fan, the chaiwala |
| Chemist, UIT Sector 2 | boatyard | A town medical store | Glass display counter with medicine boxes, billing screen, wall-to-wall medicine shelves, a green PHARMACY sign, a medicine fridge, the pharmacist |
| Studio Nine Photo Lab, Phool Bagh | studio | A small-town photo studio | Grey backdrop and stool, umbrella light, camera on a stand, a counter with a printer, framed wedding, passport, birthday and graduation prints, the photographer |
| Trade Centre lobby, Alwar Bypass Road | tower | An office-block reception | Reception desk with a clerk, waiting sofa, lift doors, plants |

## Physics inside

- Walls, counters, tables, beds, racks and people are solid.
- Chairs and loose parcels are real rigid bodies. Walk into them and they slide, and they tip over
  if you hit them hard enough. They make a knock sound when they land.
- Mara's push is applied from her walking speed, a little above each object's centre of mass,
  so light things topple and heavy things only slide.

## How it is built (for developers)

- Code: `src/world/Interiors.ts`. Each room is an `InteriorDef` with a `build(kit)` function.
- Every room sits in a sealed box 60 m below the street, under its own building
  (`INTERIOR_FLOOR_Y = -60`). Entering teleports Mara there, so the city keeps streaming as usual.
- Rooms are built the first time you enter them.
- Inside, the sun becomes the ceiling light, fog and rain are switched off, the camera moves in
  closer, and the street sound is muffled under a room-specific sound bed (fans, kitchen sizzle,
  typing, clinks).
- Story goals can require a room: `{ type: 'reach' | 'interact', ..., inside: 'thana' }`. The
  objective marker shows at that building's door while you are outside, and in the room once
  you are in.

## Sources

The research behind the layouts and furniture (web searches, December 2026):

- 2BHK flats in Bhiwadi societies:
  [Ashiana Housing, Bhiwadi](https://www.ashianahousing.com/premium-homes/bhiwadi-delhi-ncr),
  [Omaxe Europia, Bhiwadi](https://www.omaxe.com/residential-property-in-bhiwadi/omaxe-europia),
  [Ashiana Gardens (Square Yards)](https://www.squareyards.com/bhiwadi-residential-property/ashiana-gardens/309261/project),
  [Ashiana Utsav 2BHK (Housing.com)](https://housing.com/in/buy/2bhk-flat-for-sale-in-ashiana-utsav-care-homes-AG54smC4)
- Dhabas:
  [Dhaba (Wikipedia)](https://en.wikipedia.com/wiki/Dhaba),
  [Smithsonian: roadside dining in India](https://www.smithsonianmag.com/travel/roadside-highway-dining-india-dhaba-cuisine-tradition-180957795/),
  [SCMP: India's dhaba restaurants](https://www.scmp.com/magazines/post-magazine/food-drink/article/3201769/indias-dhaba-restaurants-scattered-roadside-truck-stops-nationwide-staple-and-high-end-versions),
  [t2: charpoys and truck art](https://t2online.in/goodlife/food-beverage/bright-walls--charpoys-and-truck-art--step-inn-dhaba---restaurant-brings-highway-india-to-life-on-the-durgapur-expressway/2002581),
  [Manja charpoy (Google Arts & Culture)](https://artsandculture.google.com/asset/manja-charpoy/EQEX813HoKHrzg?hl=en)
- Police stations in Rajasthan:
  [Rajasthan Police (Wikipedia)](https://en.Wikipedia.com/wiki/Rajasthan_Police),
  [Rajasthan Police Act, 2007](https://courtbook.in/bare-acts/rajasthan-police-act-2007)
- Kirana stores:
  [Retail Brew: inside India's kirana stores](https://www.retailbrew.com/stories/2022/03/22/inside-kirana-stores-india-s-ubiquitous-mom-and-pop-shops),
  [Petpooja: kirana store items list](https://blog.petpooja.com/procurement-cost-control/kirana-store-items-list/)
- Bhiwadi warehouses:
  [RIICO, Rajasthan's industrial lifeline](https://egov.eletsonline.com/2019/03/riico-rajasthans-industrial-lifeline/),
  [Warehouse racks in Bhiwadi (Indian Yellow Pages)](https://www.indianyellowpages.com/bhiwadi/warehouse-racks.htm),
  [JETRO: Rajasthan industrial parks (PDF)](https://www.jetro.go.jp/ext_images/world/asia/in/industrial_park/pdf/rajasthan_202511.pdf)

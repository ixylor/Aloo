# Changelog

## A look at every tool, in every setting

- Crop PDF, Hide parts of a PDF, Sign and write on a PDF, and Organize PDF pages show the page large in the main area, not small beside the settings.
- Address labels with their own size: the number boxes no longer lie over each other, and the label size can be read in full.
- Buttons on a grey panel look like buttons in Collage maker, Join pictures, Scan to PDF and others, and the main button is dark there again.
- Empty grey boxes are gone from Collage maker and Favicon maker, and a stray small square from Fit a photo for social media.
- Long words beside a tick box line up on the second line. Rows of files in Merge PDFs and Images to PDF keep their buttons together.
- Compare text gives its room to the words, not the line numbers, and the CSV table has space around its cells.

Not done: a picture of the first page in the other PDF tools.

## A tidier random picker

- From and To were squeezed into tiny boxes at the edge. They now have room, and the cause is fixed for every page with a heading above fields that hide.
- One switch chooses between a list, teams and a number. The result stands beside the fields on a computer, and a picked number is large.

Not done: picking several numbers at once.

## Resize and make the file smaller in one go

- Resize image has a tick box, "Make the file smaller too", with a target size. The photo gets the width and height asked for and a file under that size. When both are not possible, the width and height are kept and the page says so.
- With the box ticked a PNG is saved as JPG, and the page says so before the button is pressed.

Not done: a target size in the other photo tools, such as Crop and Rotate.

## Fixes from trying every tool

- Photos up to 64 megapixels and 50 MB open, so the full-size setting on many phones works. Above 32 megapixels they are made smaller first, and the page says so.
- An HEIC photo gets a clear answer: how to make the phone save JPG.
- Resize says what is needed before a photo is added, and why a photo was refused, beside the width and height.
- A result or a reason that starts off the screen is brought into view.
- Rotate or flip turns the large picture, not only the small one.
- Tools say what is missing before their button works, and Split PDF and Rotate PDF ask for the pages.
- Several photos show as small pictures side by side. No button is cut off on a small phone.
- UUIDs follow the number as it is typed, percentages have two decimals, "1 Mile", and code names without apostrophes.

Not done: opening HEIC photos in browsers that cannot read them.

## The potato

- The page-not-found page has a potato for its zero: aloo is Hindi for potato. It blinks, and stays still for people who ask for less movement.
- When a file cannot be opened or a tool stops, a sorry potato stands beside the reason. It loads only then, and never for a password, a field to correct or a size that could not be met.

Not done: the potato in tools that show errors in their own way, such as Extract ZIP, ID card print and Merge PDFs, and error codes in tools, which do not know the cause as a code.

## Clearer pages: bigger buttons, an icon for every tool, and a new search box

- Calmer colours. Photos sit on a neutral background, and each kind of tool has a colour of its own.
- Every tool has its own icon, on the homepage, in search, in the sidebar and beside its title. The homepage shows the tools as coloured tiles in place of a long list.
- Search is one box. An added photo or PDF sits inside it, typing narrows what can be done with it, and the tools found open out of the same box.
- When a file is done, the result and Download come first and the settings follow. On a phone, the reason a file could not be opened is on the screen.
- Input fields, dropdowns, radio buttons and tick boxes share one look and line up on every page.
- A switch for a dark look, kept in this browser.
- The signature pad in Sign and write on a PDF loads when it is first opened.

Not done: two columns on the pages that print a sheet of labels, prices, a resume or a biodata.

## The same colours on every device

- Pages keep their light colours on a computer or phone set to dark mode.


## Crop PDF on a phone

- The page you draw on now comes right after the file, so it is on the screen without scrolling.

Not done: the same check for the other tools you draw on.

## New look: pinned tools and clearer file steps

- Pin favourite tools, put them in your own order, and find them on every page. Your most-used tools sit just below.
- The homepage has a new search box, four shortcuts, and a short list of choices when you add a file. Search recognises everyday phrases in English, Hindi, and Hindi typed in Latin letters.

- Picture and file tools wait for their action button. You can keep adjusting the settings and see the preview while you work.
- The work area shows the file beside its settings on a wide screen and above them on a phone. After one finished file, What next? can bring it or the original to another tool. ID card print and Hide parts of a PDF open empty.
- Send files loads the pairing code when it has to connect.

Not done: the error picture.

## Ready to go live

- Privacy and Licences pages, linked at the bottom of every page.
- A preview picture for shared links, `robots.txt`, and one setting (`PUBLIC_SITE_URL`) for the site's address.
- Downloaded models are cached for a year, like the engines.

Not done: the site has no address of its own yet; it runs on a free one.

## Sign and write on a PDF

- Add a drawn signature or a signature picture with the paper cleaned away. Place words, dates, ticks and crosses on a page, or copy a mark to every page.
- Download a signed copy without changing the original. Locked files must be unlocked first.
- Not done: digital signatures (DSC) or typing into a PDF's own form boxes.

## Hide parts of a PDF

- Draw, move, resize or remove black boxes with a mouse, touch or keyboard. Copy a box to every page or choose to turn every page into a picture. Open one PDF up to 100 MB, including a locked PDF with its password. Choose the PDF on the tool page so it stays in memory.
- Pages with boxes are replaced with pictures. The PDF is rebuilt without its original document details, bookmarks, destinations, attachments, forms, scripts, page labels or reading structure. If extra items could still come along with copied pages, every page becomes a picture and the result explains why.
- The new file is opened again to check its page count and confirm its picture pages have no searchable text. A failed check stops the download.
- Not done: finding words automatically, and keeping searchable text on pages with boxes.

## Watermarks, page numbers, crop and pages per sheet for PDFs

- Add watermark to PDF: text or a picture (JPG, PNG with see-through parts, WebP), in one of nine spots or repeated across the page, at an angle, with a strength from faint to solid, on all pages or the ones typed. Text in plain English letters uses the built-in Helvetica font and stays text; text in other scripts such as Hindi is drawn as a picture with the device's fonts. Page 1 of the result is shown.
- Add page numbers: six places, the first number, four styles (1, Page 1, 1 of N, Page 1 of N), text size, distance from the edge, no number on a cover page, chosen pages, and Bates numbers (text before the number and zero-padded digits, such as ABC000123). Search finds it by "bates".
- Crop PDF: draw, move and resize a box on the page, or type the margins in millimetres; crop every page or one. The page says plainly that the hidden part stays inside the file.
- Pages per sheet: 2, 4, 6, 8, 9 or 16 pages on A4 or Letter sheets, turned sideways when the pages fit bigger that way, across or down, with margins and optional lines around the pages. Pages are placed as they are, so text stays sharp.
- The page editor has four new calls: `alloo_pdfedit_page_sizes`, `alloo_pdfedit_stamp` (marks in a form of their own, drawn after the page's untouched content), `alloo_pdfedit_crop` and `alloo_pdfedit_n_up` (form XObjects made from the pages). All four respect each page's rotation and crop box offset.
- Not done: removing the hidden part when cropping (Hide parts of a PDF does that), a live preview before making the file, marks for PDFs with a password (unlock them first), fonts other than Helvetica for English text, page ranges and booklet order in Pages per sheet, and keeping links, form fields and bookmarks on the sheets.

## CSV viewer, unreadable text, and sizes in centimetres

- Open CSV and TSV files up to 100 MB. Scroll large tables, sort, find and clean rows, then save a copy for Excel or as plain CSV or TSV.
- Open text files up to 50 MB, choose how to read garbled letters, and save in UTF-8 or UTF-16 with the line ends you need.
- Enter a custom photo size in cm, mm or inches, see its pixel size, and save the JPG with the chosen DPI.
- A file added on the homepage goes along to any tool that takes it, from the matches or from the full list.
- Not done: editing cells, saving as an Excel workbook, and sizes for named exams that could not be checked against an official notice.

## Rename many files and find duplicates

- Rename up to 1,000 files at a time. Preview names as you type and save copies in a ZIP with the original contents. The ZIP puts all the copies together at the top level.
- Find files with the same contents and see how much space the extra copies take. Only files that share a size need checking, and empty files are grouped without being read. You can cancel the check or copy the result list.
- Not done: renaming in place, keeping the folder layout in the ZIP, and deleting files (a website cannot).

## Tick boxes and homepage size

- Tick boxes and radio buttons line up with their words on every page, and the whole label can be tapped.
- The homepage loads its search words when someone first uses the search, so it stays small as tools are added.

## Age limit check, random picker, timer and exam countdown

- Check your exact age on the date in an exam notice, apply extra years to the highest age, and see the birth dates that fit.
- Pick entries from a list, make even teams, or draw a random whole number.
- Set a timer with an optional sound or use a stopwatch with laps. Track up to 50 exam dates and choose whether to keep them on this device.
- Not done: exam presets, category relaxation tables, saved draw records, and exam notifications.

## Memes, social sizes and blurred backgrounds

- Add words to a picture or a white strip above it. Long captions wrap and shrink to fit, including Hindi.
- Fit a whole photo to one of seven social sizes with blurred or solid space around it, or choose a crop that fills the frame.
- Find the person in a photo and soften the background while keeping the person sharp. The person finder downloads its files when you ask it to start.
- Saved pictures leave out the original photo details, such as when and where it was taken.
- Not done: ready-made meme pictures, custom social sizes, and manual touch-ups around hair.

## Signature maker, photo DPI and bigger files

- Draw a signature with a finger, pen or mouse. Save it as a see-through PNG, a white JPG or a JPG sized for a form.
- Check the DPI and printed size of a JPG or PNG. Change the DPI while keeping the picture data intact.
- Make a photo meet a form’s minimum KB. Keep the picture data in JPGs, or save PNG and WebP photos as high-quality JPGs first.
- Not done: saved signature drafts, DPI changes for formats other than JPG and PNG, and resizing several files at once.

## Split, join and shape pictures

- Split a picture into numbered parts, choose square parts if needed, and save each part or the full set as a ZIP.
- Join up to 20 pictures across or down. Change their order, set the gap and its colour, and save as JPG or PNG.
- Make a circle, oval, rounded rectangle, heart or star, and zoom in on a face. Save as PNG with see-through, white or black corners.
- Not done: drawing your own shape, and several pictures at once in Split and Round.
## PDF to Word, Excel and PowerPoint

- PDF to Word: paragraphs (lines joined by spacing, indents, list marks and sentence ends; words split with a hyphen mended), headings by font size, bold, tables, and pictures cut from the page in reading order, with a page break between pages. Or "Keep the page look": each page becomes a picture with its words kept behind it, in a section the size of the page.
- PDF to Excel: one sheet per page. Words are grouped into rows by their height on the page and split at wide gaps; two or more such rows close together make a table, with columns where the pieces line up. Amounts are stored as numbers with a matching format: Indian grouping (1,23,456.78), international grouping, ₹, Rs., INR, "/-", brackets or a minus sign for negatives, and percentages. Codes with a leading zero, long digit strings (phone, account and Aadhaar numbers) and dates stay text.
- PDF to PowerPoint: one slide per page, widescreen or the shape of the pages, with the page as a picture at 150 DPI and its words in a text box behind it so they can be searched.
- All three: "Read scanned pages too" reads pages with no text of their own (English, Hindi or both); it is on by default only when the PDF has such pages, and the download size is shown first. A locked PDF opens with its password, used for the job and never saved. Up to 200 MB and the first 300 pages.
- The Word, Excel and PowerPoint files are written here (`apps/web/src/lib/ooxml.ts`) and packed by the archive engine. Tests read them back with a strict XML reader and check content types and relationships.
- The page drawer has two new calls: `alloo_pdfrender_words` (each word with its box on the page as shown, a font size measure, its line and whether it is bold) and `alloo_pdfrender_pictures` (the boxes of pictures on a page, including those inside form groups).
- Not done: the files were not opened in Word, Excel, PowerPoint or LibreOffice here (none is installed); they are checked by tests only. Text in two or more columns is read across the columns. Font names, colours, underline, italics, links, headers and footers, merged table cells and tables without gaps between columns do not come across. Pictures are cut from the drawn page, so text drawn over a picture comes with it. Pages turned sideways inside a scan are not straightened.

## Shop rate list and photo check

- Type prices and optional group headings, choose a design, and print an A4 list or save it as a PDF. Fit the page adjusts the text size and can use two columns. The list stays in the tab.
- Check a photo’s file type, pixel dimensions and KB against a form preset or your own limits. Open the same file in Photo for forms to make changes.
- Not done: paper sizes other than A4, saved price lists, and checks for background, face or date.

## Visiting card maker

- Print ten cards per A4 sheet in two sizes, with three designs, an optional logo, a contact code, and cutting marks in the margins.
- Not done: two-sided cards, background pictures, and files for a printing press.
## OCR PDF and Image to text

- OCR PDF: read the text in scanned pages (English, Hindi, or both) and save a searchable PDF with the same pages and invisible text over them, so words can be found, selected and copied (PDF to text then reads them), or save just the text. Pages that already have text are left alone unless you say otherwise. Progress per page and a Stop button. A locked PDF opens with its password and stays locked.
- Image to text: copy the words from a photo, scan or screenshot, or save them as .txt.
- New engine `ocr`: Tesseract 5.5.6 (LSTM reader only) and Leptonica 1.87.0 built for WebAssembly with Zig, about 760 KB gzipped. The language files (about 2.0 MB for English, 0.9 MB for Hindi, gzipped) download only when reading starts, after a size notice, and are kept on the device. Measured: a sparse A4 page at 300 DPI in about 0.5 s and a full page of small text (690 words) in about 6 s, as WebAssembly in Node on the development machine.
- The page editor can add an invisible text layer to pages (`alloo_pdfedit_text_layer`).
- Not done: handwriting, pages turned sideways or upside down in the scan (no automatic turning), skewed scans are not straightened, other languages, and reading pages in parallel. Hindi was checked only by loading and running its language file in tests; no Hindi page was read in a test. The native test was run on Windows only.

## Name stickers and address labels

- Paste names or addresses, choose a ready size or enter your own, and preview up to three sheets. Print up to 50 A4 sheets or save them as a PDF from the print window. Start at a later sticker on a used sheet or adjust where the labels print. The list stays in the tab.
- Not done: pictures or QR codes on labels, reading Excel files, and paper other than A4. Not yet tried on a real sticker sheet.
## Send files: steadier pairing

- On a busy device the connection could open before the page had been told the other device's answer was taken in. The sender then had no fingerprint for the matching words and wrongly said "Couldn't read a file". The page now waits up to 5 seconds for both fingerprints, reads any SHA hash the browser uses (including the hash name in the words), and says "Couldn't read a file" only when a file really can't be read.
- The words are worked out a new way, so both devices need the same version of the page to show matching words.

## Hide part of a picture

- Cover areas with black, white or squares using a mouse, touch or keyboard. Save a JPG, PNG or WebP at its original dimensions with the covered areas replaced and hidden photo details removed.
- Convert image shows JPG and PNG in its list from the start, so slower computers never show an empty list.
- Not done: finding faces and numbers automatically, several pictures at once, and PDFs.
## PDF to text, Kruti Dev to Unicode, and Clean up text

- PDF to text: copy the words out of a PDF page by page, as plain text line by line or as Markdown paragraphs with "--- Page N ---" marks. Hindi and other scripts come out as Unicode when the PDF maps its letters to Unicode. A locked PDF opens with its password, which is used once and never saved. Pages with no text, such as scans, are listed. Copy the text or save it as .txt or .md. The page drawer engine has a new call that reads a page's text and line positions.
- Kruti Dev to Unicode: change old Hindi typed in the Kruti Dev 010 font (Remington layout) to Unicode Hindi and back, including the short i sign, the r above a letter, half letters, dots below and joined letters such as क्ष, त्र, श्र and क्र. The page says so when the text seems to be the other kind.
- Clean up text: join lines broken in the middle of sentences, mend words split with a hyphen, remove extra spaces and hidden characters, change special spaces to normal ones, and optionally straighten quotes or remove empty lines. The page lists what changed.
- Not done: OCR for scanned pages. PDFs whose fonts do not map letters to Unicode (common in older Hindi PDFs) give wrong letters. Text follows the order the PDF stores it, so some multi-column layouts and tables come out of order. Chanakya and other old Hindi fonts. English words inside Kruti Dev text are changed as if they were Hindi.

## Typing test

- Practise timed typing in English or Hindi with built-in passages or your own text. See speed, accuracy and a list of mistakes. For Hindi, use built-in Inscript or your own keyboard. Your text, settings and results stay in the tab.
- Not done: built-in Remington GAIL and CBI (they need a checked key table; a keyboard already set up on the computer works), Kruti Dev, half mistakes, and marking by the rules of one exam.

## Official PDFs in ID card print

- Open a photo or an official PDF for either side of a card. Enter the password if the PDF asks for one, pick a page if needed, and mark the card's corners. Reuse the front's PDF page for the back when both sides are on it.
- The card is marked by hand. Automatic card finding is still to be done. This has yet to be tried with a real e-Aadhaar or e-PAN file.

## Resume and marriage biodata makers

- Fill in a resume or marriage biodata, choose one of three designs, and preview it in English or Hindi. Add an optional photo and print to A4 or save as PDF from the print window.
- Choose to keep a text draft on this device. Start again clears the draft.
- Not done: a Hindi form, draft photos, and Word export. Hindi text prints correctly, but copying or searching it in a saved PDF may not work well.

## UPI and contact QR codes

- Make a payment QR code from a UPI ID and name, with an optional amount and note. Make a contact QR code that phones can save from a name and a phone number or email. The details stay on this device and disappear when the page closes.
- Print a black-and-white card for any QR code. Payment cards show the recipient and payment details. Other cards can have a title you type.
- Payments and UPI ID verification happen in the payer's app.

## GST, loan, marks, amount in words, and cash tools

- Add or remove GST, work out loan payments and interest, and convert marks or CGPA with the working shown.
- Write rupee amounts in English and Hindi, or count notes and coins and print the count. Everything updates as you type on this device.
- Not done: GST on several items in one bill, extra loan payments and changing interest rates, and saving a cash count. CGPA formulas differ by board, so the page shows the one it used.
## Save pictures from a PDF

- Save every picture inside a PDF: JPEG photos byte for byte, others (gray, colour, or indexed colours, with see-through parts) as PNG. Pictures under 16 pixels are left out unless asked for. Several pictures come as one ZIP or as separate files.
- Not done: JPEG 2000, JBIG2, and CMYK pictures, which are listed as skipped; pictures drawn inside the page's own instructions (inline pictures); stencil masks.

## Flatten PDF

- Make filled form fields and comments part of the page so they can't be changed. Fields filled without their own look get a plain one first. Comments that are not printed are left out.
- Not done: choosing which fields or comments to flatten, and PDFs with a password (unlock them first).

## Front and back scans in Merge PDFs

- Merge PDFs has a Front and back scans mode: add a PDF of fronts and one of backs to get front 1, back 1, front 2, back 2. Backs scanned in reverse order are put right (on by default). Different page counts are explained plainly.
- Not done: a pile with blank backs or one more front than backs.

## Organize PDF pages

- See small pictures of every page, drawn as they scroll into view, and reorder pages by dragging or with Move buttons, turn, delete (with Undo), add pages from other PDFs, and insert blank pages (A4, Letter, or the size of the page before). Saves one PDF.
- PDFs with a password open with it. The password stays on the page only until Start over, and the saved PDF has none.
- Not done: dragging by touch (use the buttons), choosing several pages with a long press, and keeping the password on the saved copy.

## Any background for passport and form photos

- Photo for forms can put a white background behind a person. Passport photo sheet offers white or light blue and can find each person on the sheet after one press. Plain backdrops change without the extra download.
- The first use of Find the person downloads files for offline use. Adjusting the crop, photo size, copies, or colour reuses the earlier result. If a photo fails, it can still be saved with its original background.
- Not done: brush touch-ups in these two tools or choosing between several people in one photo.

## Favicon maker

- Turn one picture into square, rounded, or circular site icons. Preview them at their actual sizes, save the favicon or the full ZIP, and copy the lines to add to your site.
- Not done: animated icons or moving the picture within the square.

## Collage maker

- Arrange two to nine photos in one picture. Reorder and crop them, choose the picture shape, and set the space and colour between photos.
- Preview the collage and save it as JPG or PNG.
- Not done: drag-to-reorder, text on the collage, or resizing individual spaces.

## Watermark image

- Add text or a picture to a batch of JPG, PNG, or WebP photos. Set the place, size, strength, and angle, or repeat the mark across each photo. Text uses the device's fonts and picture marks keep their see-through areas.
- Preview the first photo as you work. Save the photos in their original file types individually or in a ZIP. Text and settings stay on the page.
- Not done: GIF and BMP photos, several different marks on one photo, and saved presets.

## Adjust image

- Change brightness, contrast, and colour, blur or sharpen a batch of photos, or make them black and white. Compare the first photo with its original as you work.
- Save JPG, PNG, and WebP photos in their original type. GIF and BMP save as a single PNG. Download photos separately or in a ZIP.
- Not done: levels and curves, colour temperature, ready-made filters, and adjusting only part of a photo.
## PDF to images

- Save chosen pages of a PDF (all pages, or ranges like 1-3, 5) as JPG, PNG or WebP pictures at 72, 150 or 300 DPI, as one ZIP or separate files. Small page previews are drawn as they scroll into view. Pages are drawn one at a time in a worker, so only one page's pixels are held at once. PDFs with a password are asked to be unlocked first.
- New engine `pdfrender`: PDFium (chromium/8242) compiled to WebAssembly with Zig, without JavaScript, XFA forms, Skia or system fonts (3.3 MB, 1.7 MB gzipped; loads only after a PDF is chosen). An A4 text page at 150 DPI draws in about 35-70 ms in Node.js on the development machine. Pictures are capped at 64 megapixels; damaged files are reported, never crash the page.
- Reusable page drawer for other tools: `renderPage(file, pageIndex, { dpi | width, password? })` → ImageBitmap, `pageCount`, `isEncrypted` (`apps/web/src/lib/pdf-render-client.ts`, or `apps/web/src/workers/pdf-render-engine.ts` inside a worker). A password opens the PDF for that call only, with distinct "password-needed" and "wrong-password" errors; it is never kept or shown in errors, and no unlocked copy is made.
- Tests: native C tests (colours, sizes, turns, limits, damaged and cut-short files, a 40-bit locked PDF), 8 unit tests through the wrapper (including passwords), 2 browser tests (Images to PDF → PDF to images round trip with sizes and colours; locked and damaged files) and a page budget test.
- Not done: fonts a PDF does not include are drawn with PDFium's standard fonts (no Indian-language or CJK fallback fonts); XFA-only forms show PDFium's placeholder page; the whole PDF is held in memory (up to 500 MB).

## Print photos

- Arrange photos and copies on A4, 4×6, 5×7, or your own paper. Choose how many photos to put on each page or set an exact photo size. Keep the whole photo, fill the space, or print in black and white.
- Preview the first page, print at actual size, or save JPGs or a PDF. Photo files stay on the device.
- Not done: drag-to-reorder, manual crop adjustment, and measurement on a physical printer.

## Scan to PDF

- Find page edges in phone photos, adjust the corners, and turn or reorder the pages. Save a clean colour, black-and-white, or original-colour PDF on A4 or pages that fit the photos.
- Set a size limit for the whole PDF. The tool lowers image quality and then resolution, and reports when the limit is too small.
- Not done: text recognition, curved book pages, and live camera view.

## Signature and thumb print

- Clean ink from a paper photo, adjust its colour, turn it, and cut close to the ink. Save a 300 DPI JPG at the form's pixel and file size limits, or save a see-through PNG.
- Not done: ruled or patterned paper, stamps over signatures, and several signatures in one photo.
## Compress PDF

- Make a PDF smaller to a size you type (quick sizes 100 KB, 200 KB, 500 KB, 1 MB, 2 MB) or with Smallest, Balanced or Best quality. The result says plainly "Before 2.6 MB → 193 KB (under 200 KB)". When the size cannot be reached at 90 DPI, the lowest resolution that keeps pages readable, the page says so and offers the smallest file it could make. A file already under the target is kept as it is, and a result is never larger than the original.
- How: the page engine (qpdf) finds the photos and scans on every page (also inside placed drawings) and hands them out one at a time. JPEG pictures are decoded and saved again with MozJPEG in the same worker; lossless pictures are turned into JPEGs only when they look like photos (many colours), drawings stay lossless. One quality is searched for the whole document, from a few measured qualities per picture, then the resolution steps down (300, 200, 150, 120, 100, 90 DPI across the page) only when the quality would drop below 40. Everything else is only packed tighter (object streams, strongest Flate). Text, fonts, drawings, transparency masks and pictures in other formats (JPEG 2000, JBIG2, CMYK) are never changed; text stays selectable.
- The page engine gets seven new calls. Added native tests, 12 unit tests (targets hit on a photo-heavy PDF, text kept, masks kept exact, unknown formats byte for byte the same, presets, memory), 2 browser round trips and a page budget test.
- Not done: pictures used only in annotations, patterns or Type 3 fonts are not made smaller; CMYK and JPEG 2000 pictures are kept as they are; unused fonts and duplicate pictures are not removed.

## Joint photo or signature

- Put two photos side by side, place a signature below a photo, or add a name and date. Adjust the crop and save a 300 DPI JPG at the pixel dimensions and within the file size range you enter.
- Not done: signatures on patterned or coloured paper, more than two people, and built-in official sizes (they change with each notice, so the page asks people to check it).
## Unlock, protect, repair and clean PDFs

- Unlock PDF: type the password of a PDF you own (for example an e-Aadhaar or e-PAN) and save a copy named "-unlocked" that opens without it. A wrong password gets a plain "That password doesn't open this PDF." Passwords are never guessed or tried in turn. PDFs that open without a password but limit printing or copying can have those limits removed, and the page says so.
- Protect PDF: AES-256 (revision 6) with a password typed twice. Printing and copying text can be allowed. The owner password is random and thrown away. The page notes that readers follow these limits but cannot be forced to.
- Repair PDF: reads damaged files with recovery and writes them again cleanly with object streams and a fixed index. It says in plain words what was fixed, checks that the new file opens without recovery, and refuses when no pages can be found.
- Remove PDF details: shows the title, author, apps, dates, XMP metadata and private app data found first, then removes them (and page previews if chosen). Pages are unchanged.
- The page engine (qpdf) gets six new calls. Random bytes come from the browser's crypto.getRandomValues. Passwords are never stored or logged and never appear in error text, and their copies in engine memory are overwritten. Tests check this. Added native tests, 13 unit tests through the wrapper, 4 browser round trips and a page budget test. Each page is 15.3–16.0 KB gzipped before a file is added. pdfedit.wasm is 263.6 KB gzipped.
- Not done: PDFs encrypted with certificates (not passwords) are not supported, and pages lost in a damaged file cannot be brought back.

## ID card print

- Arrange and straighten card photos at true size, together on one side or lined up for printing on both sides.
- Share 300 DPI JPG, ZIP, PDF, and true-size printing with Passport photo sheet. Card photos stay on the device.
- Not done: opening the official PDFs, finding the corners by itself, and rounded card corners. Sheets have not been measured on a real printer.

## Passport photo sheet

- Added true-size photo sheets for printing and cutting, with per-person crops, copy counts, name and date strips, and plain backdrop changes.
- Added 300 DPI JPG downloads, ZIP downloads for multiple sheets, and a PDF sized to the chosen paper.
- Not done: background changes work on plain backdrops only (no automatic cut-out for busy ones yet), no face guide in the crop, no saved shop settings, and sheets have not been measured on a real printer.


## Foundation

- Added the tool registry, on-demand engine loader, worker task runtime, shared browser helpers, and photo and signature presets.
- Added the binary engine, native and WebAssembly builds, and a CRC32 benchmark that checks all three implementations against the same input.
- Passed 83 foundation unit tests and the native binary suite. The homepage, tool pages, and site-wide browser and performance checks come next.

## Website shell and image compression

- Added the static homepage, tool search, frequently used links, file handoff, and a 404 page.
- Shipped Compress image with local batch processing, target sizes, individual downloads, and ZIP downloads. Other tools are listed as coming soon. Category pages are deferred.
- Hardened worker error handling, CSV conversion, the encrypted file header, and the binary engine wrapper.
- Measured 6.6 KB gzipped for the homepage and 7.4 KB gzipped for Compress image before adding a file. Homepage CSS measured 1.7 KB gzipped.

## MozJPEG evaluation

- Built the pinned MozJPEG 4.1.5 encoder and decoder for native and WASM use. The encoder uses trellis quantization, optimized Huffman tables, 4:2:0 sampling, and a fixed progressive scan script by default. Added luma SSIM and a worker switch that loads MozJPEG on the first JPG job and falls back to the browser encoder if loading fails.
- Quick sizes show which preset matches the target, and individual image downloads use filled ink pills. Compress image measured 7.5 KiB gzipped before adding a file.
- **Kept the browser encoder as the default.** At a 20 KiB limit, Chromium 161 scored higher on all three photos. Each input was center-cropped and resized to 2400 × 1600. Both encoders used the same target-size search. Outputs were decoded in Chromium and resized back to 2400 × 1600 for SSIM.

  | Photo | Chromium bytes | Chromium SSIM | MozJPEG bytes | MozJPEG SSIM |
  |---|---:|---:|---:|---:|
  | Moraine Lake Panorama | 20,165 | 0.809 | 20,379 | 0.771 |
  | Carondelet Street | 19,255 | 0.502 | 18,523 | 0.443 |
  | Close up of a feather | 19,498 | 0.677 | 18,228 | 0.614 |

  [Moraine Lake Panorama](https://commons.wikimedia.org/wiki/File:Moraine_Lake_Panorama.jpg), [Carondelet Street](https://commons.wikimedia.org/wiki/File:New_Orleans_2014-40_2400_block_Carondelet.jpg), [Close up of a feather](https://commons.wikimedia.org/wiki/File:Close_up_of_a_feather.jpg)

- The WASM file is 389,117 bytes raw and 96,046 bytes gzipped. On a Ryzen 5 5625U with Zig 0.17.1, a progressive quality-75 encode of the 2400 × 1600 lake crop took a median of 247.86 ms in native code and 332.38 ms in Node 22.17.0 WASM, including the WASM wrapper's buffer copies. Each median uses five runs after one warm-up. Both paths produced 274,178 bytes.
- The comparison covers three photos and one Chromium version. Visual preference and speed on mobile hardware remain unmeasured.
- The build, native tests, and both Task 3 unit suites passed. The full run still reports missing image-header and JPEG-padding helpers in two unit suites and failed saved-data recovery on both Playwright projects.

## Compress image review fixes

- Check PNG, JPG, WebP, GIF, and BMP headers before decoding. Reject photos over 32 megapixels and block homepage handoffs over the tool's 25 MB limit.
- Keep the original file when encoding would fail to make it smaller. Stop shrinking at the minimum scale or when pixel dimensions stop changing. Choose MozJPEG below 0.02 target bytes per output pixel and fall back to the browser encoder if it fails.
- Recover from a stopped image worker and malformed usage data. Build each batch ZIP once and release download URLs when results change. Use the system temporary directory for benchmark binaries and native compiler probes.
- Added the JPG padding helper covered by the existing unit suite. The build, 125 unit and performance tests, and native tests passed. The original file is kept only when the output format is unchanged.

## Photo for forms

- Added form presets, custom pixel and KB ranges, and a crop frame that moves with dragging or arrow keys. Photos start slightly higher in the frame and signatures start centered.
- Reused the image worker for exact-size JPG downloads and padding when a file falls below the minimum. The optional white background setting works on plain, light backdrops. Custom output is limited to 4 megapixels and 4096 px per side.
- Measured 9.2 KiB gzipped for the page before adding a file. The worker starts with the first file.

## JPG decoder limits

- The JPG decoder now rejects images over 100 megapixels right after reading the header, caps decoder memory at 256 MB on top of the pixel buffer, stops after 500 progressive scans, and fails after 100 warnings. A replacement for the MozJPEG memory backend counts every decoder allocation.
- Stray bytes before a marker and a missing end marker no longer stop a decode. A file that ends early inside the C engine still fails; the JavaScript wrapper adds a missing end marker before decoding.
- After a trap or exit, the JPG wrapper drops its instance and starts a fresh one from the same compiled module on the next call.
- Measured on a 132-byte file declaring a 16384 x 16384 progressive image: WASM memory grew by 3,222,405,120 bytes before and 393,216 bytes after.
- Not done: a 100-megapixel single-scan file still gets a 400 MB pixel buffer, and WASM memory does not shrink after large successful decodes.

## Resize image

- Resize JPG, PNG, and WebP by pixels, percent, or centimetres. See the output size as you type, keep proportions by default, and download a batch as a ZIP.
- Resize in the shared image worker. Large reductions use several steps, and each download keeps its original file type.
- Photo for forms now saves JPGs at 300 DPI, keeps the JFIF header first when adding padding, and warns when a small photo needs to be enlarged. Minimum and maximum file sizes account for forms that count kilobytes differently.
- Measured 9.34 KiB gzipped before adding a file, including HTML, CSS, and JavaScript. Crop image remains planned.

## Crop image

- Crop one JPG, PNG, or WebP at a time. Move the crop box by dragging or using the arrow keys, resize it from the corner, or enter exact pixel coordinates and dimensions.
- Added Free, Square, Passport, 4:3, and 16:9 options. The shared image worker keeps the original file type.
- Measured 9.77 KiB gzipped before adding a file, including HTML, CSS, and JavaScript. Convert image remains planned.
- The build, unit and budget tests, and native tests passed. On both browser projects, the exact crop check stops when its Y-field locator matches the “Your tools” navigation.

## Convert image

- Convert images to JPG, PNG, WebP, or AVIF when the browser can save that format. The format check runs once per tab session. JPG fills transparent areas with white.
- Reused the image worker and batch downloads. Output files keep their base names, and a batch can be downloaded as a ZIP.
- Measured 8.88 KiB gzipped before adding a file, including HTML, CSS, and JavaScript.
- Remove photo details remains planned. The browser suite’s transparency fixture needs a canvas context before it can create the test PNG. A separate browser check verified white JPG backgrounds on both browser profiles.

## Remove photo details

- Remove hidden details from JPG, PNG, and WebP photos, one at a time or as a batch with a ZIP download. Each result lists what was found in plain words, such as "Location (GPS)", "Camera model", and "Date taken".
- The binary engine edits the file bytes directly and never re-saves the picture. JPG loses Exif, XMP, IPTC, and comment blocks and keeps JFIF, colour profile, and Adobe blocks. PNG loses tEXt, iTXt, zTXt, eXIf, and tIME chunks. WebP loses EXIF and XMP chunks, and the RIFF size and VP8X flags are updated. Data after the end of the picture is removed too.
- A JPG with a rotation setting gets a small new Exif block that holds only that setting, so it still shows the right way up. PNG and WebP rotation settings are removed with the rest.
- Every length and offset is checked before it is read. Native tests cover valid files, every truncated prefix, lying segment, chunk, and RIFF sizes, and bad Exif offsets.
- Measured 8.79 KiB gzipped for the page before adding a file, including HTML, CSS, and JavaScript.
- Not done: other APP blocks such as APP3 to APP12 and multi-picture data are kept, and HEIC, AVIF, and GIF files are not supported.

## Convert image polish

- A converted file that is larger than the original now says so in plain words, the matching format is marked "(same format, saves again)", WebP and AVIF save at their own quality, and a homepage hand-off error shows while formats are still being checked.

## Remove photo details: privacy fixes

- Content Credentials are removed and listed as "Content Credentials (may include location, camera and creator)": JPG APP11 blocks that start with "JP", PNG `caBX` chunks, and WebP `C2PA` chunks.
- JPG now keeps only the APP blocks that change how the picture looks: APP0 JFIF, APP2 colour profile, and APP14 Adobe. Every other APP0 and APP2 to APP15 block (for example FPXR, Meta, Ducky, GoPro, multi-picture data, JFXX thumbnails) is removed and listed as "Other camera data".
- "Camera settings" is only listed when the Exif block holds something besides the rotation setting, or cannot be read. Cleaning a cleaned photo again says "No hidden details found". The engine has a new `alloo_photo_report` entry point for this; `alloo_photo_details` still reports every Exif block, as before.
- PNG and WebP photos now keep their rotation setting in a small new Exif block, like JPG. WebP keeps the VP8X Exif flag only when that block is written. A shorter 32-byte form (no next-block pointer) is used when that is all the space the removed block freed.
- The new blocks only reuse space that has already been read, and every new path has native tests for truncated input and lying lengths. Added native, unit, and browser tests.
- Not done: thumbnails inside a JFIF APP0 header are kept. HEIC, AVIF, and GIF files are still not supported.

## File checksum

- Make CRC32, SHA-256, SHA-512, and SHA-1 checksums for one or many files of any size. Each value has a Copy button. CRC32 and SHA-256 are on by default.
- "Compare with expected value" recognises the checksum from the pasted value's length, ignores case and spaces, and shows "Match" in green or "Does not match" in red. Pasting a checksum that is not ticked yet ticks it and makes it.
- The binary engine has a new streaming SHA-256 and SHA-512, written from FIPS 180-4, next to the existing CRC32. The page's worker reads each file in 8 MB pieces, reading the next piece while the current one is hashed, and feeds all ticked checksums from one copy. Only two pieces are held in memory at a time. Progress and MB/s are shown while it runs.
- SHA-1 is labelled "SHA-1 (older, for checking old downloads)" and uses the browser's built-in SHA-1, which needs the whole file at once, so it is limited to files up to 256 MB.
- Picks up a file handed over from the homepage. The binary engine loader is now shared by the image worker and the checksum worker.
- Native tests cover the FIPS 180-4 examples ("", "abc", the 448-bit and 896-bit messages, one million "a") fed in pieces of many sizes. Unit tests check the same values through the WebAssembly engine, compare multi-piece hashing with Node's hashes, and check the value parsing. Browser tests cover mismatches, SHA-512 by paste, several files, SHA-1, copying, and a 64 MB file made in the browser.
- Measured 9.13 KiB gzipped before adding a file, including HTML, CSS, and JavaScript. binary.wasm is 20,281 bytes.
- Measured SHA-256 alone at 172–176 MB/s (three runs, 1.1–1.2 s) on a 200 MB file made in headless Chromium on the development laptop, including reading the file. Repeat with `CHECKSUM_SPEED=1 npx playwright test checksum --workers 1 -g "200 MB" --project chromium`.
- Not done: MD5 is not offered. SHA-1 is not streamed, so it is not available above 256 MB.

## Find file type

- Tells you what a file really is from the bytes at its start, whatever its name says: the type in plain words ("PNG image", "Word document"), its usual extension, MIME type, and size. Works on one file or many at once, and picks up a file handed over from the homepage.
- Only the first 64 KB of each file is read (`Blob.slice`), so a file of any size is checked in the same short time.
- When the name's extension belongs to a different known type, it says so plainly ("This file is a PNG image, but its name ends in .jpg — the extension doesn't match.") with what to do and a "Download with the right name" link. The link points at the original file, so nothing is copied into memory. A name with no extension gets the same offer. Usual alternatives (.jpeg, .tiff, .apk as a ZIP, .csv as text) are not flagged.
- Programs are never offered a new name, and a program with a document's name gets a "Be careful" warning.
- Unknown files say "Alloo doesn't recognise this kind of file. It may be plain text or a rare format." and show the first 16 bytes in hex.
- The binary engine's detection now looks at up to 64 KB and knows: Word, Excel and PowerPoint files (newer ones by the entry names inside the ZIP, older ones by the main stream name), OpenDocument and EPUB, HEIC and HEIF (including AVIF and HEIC photos that start with the "mif1" brand), M4A, M4B, M4V, 3GP, MKV and WebM, OGG, Opus, FLAC (also behind an ID3 tag), MP3 without a tag, AAC, MIDI, UTF-8 and UTF-16 text with a byte order mark, RTF, XML, JPEG XL, Photoshop, BZIP2, XZ, TAR, disc images, web fonts, WebAssembly, Linux and Mac programs.
- Native tests feed every prefix of every sample through an exact-size heap copy under the undefined behaviour sanitizer, including lying ZIP name and extra lengths, oversize ftyp boxes, cut-short Matroska and ID3 headers. Unit tests cover the same types through the WebAssembly engine and the naming rules; browser tests cover the rename download (same bytes), several files, a disguised program, a 64 MB file, and the homepage hand-off.
- Measured 9.7 KiB gzipped before adding a file, including HTML, CSS, and JavaScript. binary.wasm is now 29,422 bytes.
- Not done: plain text without a byte order mark, CSV, HTML, SVG, and JSON are reported as not recognised. ZIP-based formats are only told apart when their entry names are in the first 64 KB. Older Office files are told apart only when the directory is in the first 64 KB; otherwise they show as "Older Microsoft Office file".

## Find file type: fonts and text

- Desktop fonts are recognised: TrueType (.ttf, including the older Mac "true" mark), OpenType (.otf) and font collections (.ttc), next to the WOFF and WOFF2 web fonts. "true" and "OTTO" are also ordinary words, so the number of font tables after them must be a small binary number before a file is called a font.
- Files with no known signature are now checked for text, over the same first 64 KB. Valid UTF-8 with no NUL or other control bytes is a "Text file". It is then named more exactly when it is clearly one of: an SVG image (`<svg`, also after an XML prolog, comments and a doctype), an HTML page (`<!doctype html` or `<html`, any case, after an optional byte order mark and spaces), JSON data (starts with `{` or `[`, holds only JSON tokens and its brackets pair up), a CSV table (the first lines, up to 20, hold the same number of commas, semicolons or tabs outside quotes), or a YAML file (starts with `---`, or most early lines are `key: value`). UTF-8 text with a byte order mark gets the same checks. An XML file whose first element is `<svg>` is an SVG image.
- Plain text, CSV and YAML need at least 32 bytes; anything shorter still shows as not recognised, because a few letters could be the start of anything. SVG, HTML, XML and JSON are found at any length.
- The naming rules know the new types: .md, .log, .csv or .json for plain text, .htm for HTML, .yml for YAML and .otf for a TrueType font are not flagged. "This file is JSON data" reads without an article.
- Every read is bounds-checked. Native tests run every prefix of each text and font sample through an exact-size heap copy under the undefined behaviour sanitizer, including characters cut short at the end, overlong and surrogate UTF-8, nesting deeper than the bracket stack, and a doctype with an internal subset. Unit tests cover the same types through the WebAssembly engine and the new naming rules.
- binary.wasm is now 36,725 bytes.
- Not done: UTF-16 text without a byte order mark, other legacy encodings (such as Windows-1252) and Markdown are not recognised as text.

## Compare two files

- Choose, drop or paste two files (a first and a second) and see whether they are the same. Results are in plain words: "The files are identical." or "The files differ: first difference at byte N (0xHEX). M bytes differ.", with both sizes and which file is bigger. When one file is the start of the other, it says where the shorter one ends.
- 16 bytes of each file around the first difference are shown in hex, with the bytes that differ marked. A byte one file does not have shows as "--".
- "Stop at first difference" (on by default) stops reading once a difference is found; the count is then left out unless every byte was already compared. Untick it to count every byte that differs, including the extra bytes of the longer file.
- "Also show checksums" adds the SHA-256 of both files, made with the engine's existing streaming hasher in the same pass.
- A worker reads both files in 8 MB pieces, reading the next pair while the current one is compared by the binary engine's `compare()`. Only two pairs of pieces are held in memory, never a whole file. Progress and MB/s are shown while it runs.
- A file handed over from the homepage goes in the first slot. The tool is now listed as "Compare two files".
- Unit tests cover the wording, numbers and excerpt marking; a budget test checks the page; browser tests cover the marked excerpt, sizes, checksums, two 20 MB files (stopping early and counting all) and the homepage hand-off.
- Measured 9.4 KiB gzipped before adding files, including HTML, CSS, and JavaScript.
- Not done: only the first difference gets an excerpt; there is no list of every differing range and no side-by-side hex view of the whole file.

## Look inside a file (hex viewer)

- Choose, drop or paste one file and see its bytes: each row shows the 8-digit hex offset, 16 bytes in hex (with a wider gap after the eighth) and the same bytes as text, where anything outside printable ASCII shows as ".". Only the dump uses a monospace font.
- Rows are drawn only for what is on screen plus a few above and below, inside a tall spacer sized to the file. Bytes are read with `Blob.slice` in 64 KB pieces, and only the last four pieces are kept, so the whole file is never read. Files too tall for the browser to scroll pixel by pixel (over about 5.8 MB) scroll in proportion instead.
- "Go to offset" takes hex, with or without 0x, scrolls there and marks the row. Offsets past the end and text that isn't hex get a plain message.
- Page Up, Page Down, Home, End and the arrow keys move through the bytes when the view has focus.
- The line above the dump shows the name, size and the file type from the binary engine's `detect()` (in a worker). Picks up a file handed over from the homepage. The tool is now listed as "Look inside a file".
- Unit tests cover offset parsing, row formatting and the page cache; browser tests cover the type line, the marked row, bad offsets, empty files, keyboard moves, a 64 MB file (checking every read is at most 64 KB and under 1 MB in all) and the homepage hand-off. A budget test checks the page.
- Measured 10.9 KiB gzipped before adding a file, including HTML, CSS, and JavaScript.
- Not done: no search for bytes or text, no editing, offsets are hex only (no decimal), and there is no selection or copy of a range of bytes.

## Split file and Join file parts

- Split file: choose one file, then type a "Part size" (like 100 KB or 5 MB) or a "Number of parts" (the box filled in last wins). Parts are named name.ext.001, .002 … and each Download link points at a `Blob.slice` of the original file, so nothing is copied into memory. "Download all" saves them one after another. A "How to put the parts back together" note mentions Join file parts and gives the `copy /b` (Windows) and `cat` (Mac, Linux) commands with the real file names.
- Plain messages for a part size that is too big, too small (over 999 parts), not a size, an empty file, or more parts than bytes.
- Join file parts: add the parts in any order, all at once or a few at a time. They are sorted by the number at the end of their names (starting at 0 or 1), and missing parts, the same part added twice, parts of different files, and names without a number are explained plainly. The joined file is a Blob made from the part files (no copying), named without the number. "Also show checksum" adds its SHA-256, made in the checksum worker.
- Unit tests cover part names, both ways of splitting, part numbers and the ordering checks; browser tests cover splitting by number of parts, "Download all", the join commands, the part-size message, gaps, duplicates, the checksum and starting over. Budget tests check both pages.
- Measured 10.0 KiB (split) and 10.2 KiB (join) gzipped before adding a file, including HTML, CSS, and JavaScript.
- Not done: a missing last part can't be noticed (nothing tells how many parts there were). Some browsers ask once before saving several files from "Download all". No progress is shown while a big joined file is saved, since the browser does it.

## Lock a file and Unlock a file

- Lock a file: choose, drop or paste one or more files, type a password twice ("Password", "Confirm password") and press Encrypt. Each file is saved as its name + ".alloo". The two passwords must match; a live hint rates the password weak, fair or strong (weak ones are flagged but allowed). "Show password" shows both boxes. A plain warning says that if the password is forgotten, nobody can open the file — not even Alloo.
- Unlock a file: choose .alloo files, type the password and press Decrypt. Each file gets its original name back. Plain messages for a wrong password ("That password doesn't open this file."), a damaged or cut-off file, a file that isn't locked with Alloo, and a file from a newer version.
- New streaming format "ALLOO2" (described in docs/FILE-FORMAT.md): PBKDF2-SHA-256 with 600,000 rounds and AES-256-GCM in 1 MiB chunks. Every chunk's check covers the whole header, its number and a last-chunk flag, so changed bytes, swapped, repeated, missing or extra chunks are all caught. The original file name is stored inside the locked data, not in the clear, and is cleaned before saving. Iterations and chunk size read from a file are capped. Files in the first format ("ALLOO1") still open.
- The work runs in a worker that reads each file 1 MB at a time with `Blob.slice` and builds the result from many small Blob parts, so a whole file is never held in memory as one buffer. Progress is shown and Cancel stops it. Passwords are never stored or logged; nothing is sent anywhere.
- Unit tests cover the layout, chunk edges, empty files, the minimum rounds, NFC passwords, the name field and its cleaning, the old format, and each change above (wrong password, missing final chunk, length rewritten, cut bytes, extra bytes, swapped and repeated chunks, changed bytes, every header field, capped settings, newer version, not an Alloo file). Browser tests cover a 5 MB round trip with no requests sent, that no password ends up in localStorage, sessionStorage or IndexedDB, the error messages, matching and weak passwords, several files and an old-format file. Budget tests check both pages.
- Measured 10.2 KiB (lock) and 9.7 KiB (unlock) gzipped before adding a file, including HTML, CSS, and JavaScript. Locking a 100 MB file in Chromium on the development machine took 0.4–0.5 s (about 225 MB/s, including making the key); run `ALLOO_BENCH=1 npx playwright test -g "100 MB" --project=chromium` to measure.
- Not done: the locked or unlocked file is still built in the browser's own storage before saving (no direct writing to disk), so very large files need free disk space for a copy. There is no way to change the password of a locked file, and old-format files over 256 MB can't be opened.

## Text tools

- Ten text tools, each on its own page: Word counter, Change text case, Format JSON, CSV to JSON, JSON to CSV, Base64 encoder, URL encoder, Remove duplicate lines, Sort text and Compare text.
- Every page has a labelled text box, results that update as you type (after a short pause for long text), a read-only "Result" box where the tool makes text, "Copy result", "Download as .txt/.json/.csv", "Open a text file" (dropping a file on the box works too) and "Clear". Files are read as UTF-8 (or UTF-16 with a byte order mark); other files are read as Windows-1252 with a note saying so. Files that aren't text and files over 25 MB get a plain message. CSV downloads start with a byte order mark so spreadsheet apps show non-English letters.
- Text over 2 million characters, and comparisons of many lines, are worked on in a worker; newer typing stops older work.
- Word counter: words (using the browser's word rules, so Hindi and languages written without spaces count properly), characters, characters without spaces, sentences (। and ॥ end sentences too), paragraphs, lines, reading time (200 words a minute) and speaking time (130).
- Change text case: UPPER CASE, lower case, Title Case, Sentence case, camelCase, snake_case, kebab-case.
- Format JSON: Format (2 spaces, 4 spaces or tab) and Minify; checked as you type, with "Line N:" and a plain message, the line marked in a short excerpt, and "Go to line N".
- CSV to JSON and JSON to CSV: separator (found automatically, comma, semicolon or tab; JSON to CSV has no automatic choice), "First row is column names", and a preview table of the first 50 rows. JSON to CSV also takes a list of lists.
- Base64: Encode and Decode, safe for any language and emoji; decoding accepts line breaks, link-safe letters and missing "=". Any file up to 25 MB can be turned into Base64, optionally as a data URL.
- URL encoder: Encode and Decode, for a single value or a whole link.
- Remove duplicate lines: ignore case, trim spaces, remove empty lines; says how many duplicates (and empty lines) were removed.
- Sort text: A → Z, Z → A, by length, shuffle and reverse order; numbers in number order (on by default) and ignore case.
- Compare text: "Original" and "Changed" boxes, side by side or in one column, removed lines in `<del>`, added in `<ins>`, and "N lines added, M removed". Copy and Download give the changes as text with "-" and "+".
- Unit tests cover the new helpers (stats, durations, de-duplication, sorting, URL and Base64 options, JSON messages, CSV separators and previews, reading files, pairing changes); browser tests cover each tool's options, errors, downloads, opened files and a 2.2 MB text; one budget test checks all ten pages.
- Measured 15.1–15.8 KiB gzipped per page before any text is added, including HTML, CSS, and JavaScript.
- Not done: browsers get slow showing text with hundreds of thousands of lines in a text box, so such text still takes a while to appear. Compare text works line by line (no word-level marks) and draws at most 5,000 rows on the page. Base64 that decodes to a file (not text) can't be saved as a file yet. No hand-off of text files from the homepage.

## Everyday tools: percentages, age, units, passwords, IDs and QR codes

- Percentage calculator: three calculators on one page ("Percent of a number", "What percent is it?", "Increase or decrease"); answers update as you type, with plain messages for a total of 0 or a change from 0.
- Age calculator: "Date of birth" and "Age on" (today by default) give years, months and days, total days and weeks, and how long until the next birthday (29 February birthdays fall on 28 February in other years). A second part counts the days between two dates, optionally including the end date.
- Unit converter: length, weight, temperature, area, volume, speed, file size (1 KB = 1,024 bytes) and time. "Value", "From" and "To" with a Swap button; picking a unit of another kind switches the kind. Kitchen measures are US sizes unless marked UK.
- Password generator: a new password on load and with "New password"; length 8–128 (slider and number, default 20); small letters, capitals, numbers, symbols, and "Avoid look-alike characters" (I l 1 O 0 o); a weak/fair/strong label and Copy. Uses only the browser's secure random numbers and never saves the password.
- UUID generator: a random version 4 UUID on load, "New", 1–1,000 at once, capital letters and no-hyphen styles, Copy and Download .txt.
- QR code generator: text or link, Wi-Fi (network name, password, security, hidden network), phone and email; four error correction levels; the code is drawn as an inline SVG as you type, with Download SVG and Download PNG (1024 × 1024). New C engine `engines/qr` wraps Nayuki's QR Code generator library (MIT, vendored unchanged) and is compiled to a 15.8 KiB WebAssembly file (6.4 KiB gzipped) that loads only when there is something to encode.
- The "Your tools" row is now named with `title` instead of `aria-label`, so form-label lookups such as "To" don't match it; its accessible name is unchanged.
- Tests: native tests for the QR engine (a known-answer code for "HELLO WORLD", the largest text, too-long text and bad levels failing cleanly); unit tests that decode the engine's codes with a small independent reader (format bits, unmasking, Reed–Solomon check, numeric/alphanumeric/byte data) for 7 texts at every level; unit tests for the new date, unit, password, UUID, number and QR-content helpers; browser tests for every tool, including that the QR engine is not requested before typing; budget tests for all six pages.
- Measured 11.5–12.7 KiB gzipped per page before any input, including HTML, CSS, and JavaScript.
- Not done: the QR code can't use a logo or colours, and there is no vCard (contact) mode. Number boxes only accept numbers written with a dot for decimals. The unit list has no fuel economy, pressure or energy. Ages use the device's calendar and time zone.

## Zip files and Extract ZIP

- Zip files: choose or drop files, or a whole folder ("Choose a folder", or drop a folder on the box; folders inside it are kept). Compression: "Smaller (slower)" (deflate level 9), "Faster" (level 1) or "Store only". Photos, videos, music, ZIP and Office files are always stored as they are, and so is any file deflate can't shrink. The result shows the honest total before and after (for example "100 MB → 48.59 MB (51% smaller)"), how many files were stored, and a Download link. The ZIP is named after the folder or single file, otherwise "files.zip"; same-named files get " (2)".
- Extract ZIP: drop a .zip to see every file, its size, the folder tree as indented rows and the total size when extracted, without taking anything out. Download one file, the selected files or all of them (each as a normal download; files with the same name get their folder added). Shows at most 2,000 rows; Download all still takes out every file.
- New C engine `engines/archive`: Alloo's own ZIP reading and writing (end records, central directory, local headers, ZIP64 for archives over 4 GB or 65,535 entries when reading and writing, store and deflate, UTF-8 names and CP437 for older archives, MS-DOS dates) with deflate and inflate from miniz 3.0.2 (MIT, vendored unchanged, only its deflate and inflate parts) and CRC-32 shared with the binary engine. Compiled to a 45.0 KiB WebAssembly file (21.1 KiB gzipped) that loads in a worker on first use. Archives and files are read 1 MB at a time with `Blob.slice`, so a ZIP larger than memory can be listed and extracted as long as each file taken out fits.
- Safety: names are cleaned before showing or saving ("..", "/" at the start, drive letters, "\" as a separator, characters Windows can't save, device names like CON, invisible direction marks) and marked "(name made safe)"; duplicate names get a number instead of replacing each other; entries whose data overlaps another entry or runs past the data area, and local headers that disagree with the directory (name, method, encryption), are refused as damaged; output is checked against the stored size and CRC while it streams and stops at the stored size, at 16 GB, or as a "zip bomb" once past 16 MB at more than 200 bytes out per byte in; password-protected entries say "This ZIP is password-protected; Alloo can't open those yet."; methods other than store and deflate, split archives and symbolic links get plain messages. Every length and offset is checked in C.
- The image tools' "Download all as ZIP" now uses the archive engine (stored, as before) instead of fflate, which was removed.
- Homepage: a .zip added to the search box now also suggests Extract ZIP.
- Tests: native C tests (round trips at every level in many piece sizes, every cut-off copy and every changed byte of an archive, 26 hostile names, a zip-slip archive, bombs with honest and lying sizes, overlapping entries, lying local headers, wrong CRC, duplicates, encryption, unsupported methods, links, damaged end records, 70,000 entries and sizes past 4 GB); unit tests through the JS wrapper (the same safety cases, output inflated by zlib, archives with zlib data and CP437 names, 66,000 entries) and for the page helpers; browser tests (zip 3 files then extract them byte-identical, the engine not loaded before a file is added, folder tree and single download, a zip-slip archive, a zip bomb, password-protected, lying and non-ZIP files, zipping a chosen folder); budget tests for both pages and the engine size.
- Measured 12.7 KiB (Zip files) and 13.6 KiB (Extract ZIP) gzipped before adding a file, including HTML, CSS and JavaScript. In Chromium on the development machine, 100 MB of CSV-like text took 2.1 s with "Faster" (47 MB/s, to 49%), 11.6 s with "Smaller" (9 MB/s, to 41%), and 0.6 s to extract (157 MB/s). Run `ALLOO_BENCH=1 npx playwright test -g "100 MB: measure zip" --project=chromium` to measure.
- Not done: no password-protected ZIPs (reading or making), no other formats (7z, RAR, tar, gz), no split archives. Extracted files are saved as separate downloads into one folder; the folder structure is shown but not recreated on disk. Each file taken out, and the finished ZIP, is kept by the browser until saved. ZIPs whose list of files is over 16 MB (about 300,000 files) can't be opened. "Smaller" is slow on large files; empty folders are not added to new ZIPs.
- Hardening after a security review: the zip bomb check now also covers all files taken out in one go (stops once past 64 MB in total at more than 200:1, with "This ZIP would unpack to an unsafe size …"), one go is limited to 2 GB (was 16 GB) with a message to take out fewer files, Download all/selected hands each file to the page and starts its download before taking out the next (instead of holding every file until the end; the worker runtime gained `emit`/`onEvent` for this), "CON .txt" and COM¹–³/LPT¹–³ count as device names, the name table's hash is seeded at random per archive, and the too-many-files message names the real 500,000 limit; new native, unit and browser tests cover each.

## Images to PDF

- Images to PDF: choose, drop or paste up to 500 pictures (JPG, PNG, WebP, GIF, BMP); each becomes one page. Change the order by dragging a row or with Up and Down (keyboard focus follows the moved row), or remove a picture. Page size A4 (default), Letter or "Fit to image" (96 pixels per inch, at most 200 inches a side); direction "Match each picture", Portrait or Landscape; margin None, Small (18 pt) or Big (54 pt). Each picture is scaled to fit inside the margins, keeping its shape, and centred. The result shows pages, size and time, and a Download link; a picture that can't be used stops the PDF with a message naming it.
- JPG photos go into the PDF as they are (no saving again, so no quality loss) and keep their Exif orientation: the page draws them turned instead of changing the picture. Other pictures, and JPGs of a kind PDF readers can't show (12-bit, lossless, arithmetic-coded), are drawn on white and saved as JPG at quality 0.92 first; the result says how many.
- New C engine `engines/pdf`: Alloo's own small PDF 1.7 writer (no library). It reads a JPEG's header (size, grey/colour/CMYK, Adobe CMYK inversion with `/Decode`, Exif orientation) walking segments with every length checked, and writes the catalog, page tree, pages, drawing commands, `/DCTDecode` image objects with direct `/Length`, `/Info` with Producer "Alloo", the cross-reference table and trailer. The JPEG bytes never pass through the engine: the PDF is a Blob made of the engine's small pieces and the original files, so memory use stays low. Compiled to a 17.6 KiB WebAssembly file (4.9 KiB gzipped) that loads in a worker when "Make PDF" is pressed.
- Tests: native C tests (header fields for each kind, every cut-off header asks for more bytes, every header byte changed to 11 values, hostile segment lengths, short and repeated frame headers, unsupported kinds, broken Exif blocks, all 8 orientation matrices, a 3-page document read back through its own cross-reference offsets and stream lengths, call order, bad sizes, 1,000 pages, and the 10-digit offset limit); unit tests with a small PDF structure reader written for the test (startxref → xref, every offset → "N 0 obj", page count, each image stream's /Length and bytes equal to the input JPEG, page sizes and drawing commands) and for the layout helpers; browser tests (three pictures in A4 with the JPG byte-identical inside, keyboard and drag reordering, fit to image, remove, a damaged picture, the engine not loaded before "Make PDF"); a budget test for the page and the engine size.
- Measured 13.0 KiB gzipped before adding a picture, including HTML, CSS and JavaScript. In Chromium on the development machine, 10 photos of 4032 × 3024 (32.15 MB of JPG) became a 32.15 MB PDF in under 0.1 s. Run `ALLOO_BENCH=1 npx playwright test -g "10 phone-size photos" --project=chromium` to measure.
- Not done: PNG and other non-JPG pictures are stored as JPG, so screenshots and drawings lose a little sharpness (no lossless pages yet). No thumbnails in the list, no turning a single page, no "make it smaller" option, no page numbers. Colour profiles inside photos are not carried over. A JPG whose header is fine but whose picture data is damaged goes in as it is and shows as broken in a PDF reader.

## Merge PDFs, Split PDF and Rotate PDF

- Merge PDFs: choose, drop or paste up to 50 PDFs (1 GB in total). Each row shows its page count as soon as it is added; change the order with Up and Down, or remove one. The merged file is named after the first PDF ("report-merged.pdf") and keeps that PDF's bookmarks and form fields.
- Split PDF: one PDF into every page on its own, one PDF for each range ("1-3, 5, 8-"), or a new PDF every N pages, saved as one ZIP (default) or as separate downloads; or "Keep pages" / "Remove pages" to make one PDF with only some pages. Ranges are checked as you type ("Page 9 is past the end: this PDF has 5 pages."). Each new PDF holds only what its own pages need.
- Rotate PDF: turn all pages, or only the pages typed, right, left or upside down. Pages keep their contents; only `/Rotate` changes, adding to any turn already there.
- All three: a PDF with any kind of password says "This PDF has a password. Unlock it first."; damaged files say so plainly. The work runs in a worker; the engine loads when the first PDF is added. The homepage now suggests the PDF tools for a .pdf file.
- New C++ engine `engines/pdfedit`: qpdf 12.4.4 (Apache-2.0) and zlib 1.3.2, fetched at build time from pinned release archives checked by SHA-256 (`scripts/fetch-qpdf.mjs`) and built by `scripts/qpdf.mjs` with hand-written config headers. Only the library is built, with qpdf's own crypto; JPEG decoding is replaced by a stub, so pictures are copied as they are. The wrapper (`alloo_pdfedit.cpp`) has a small C interface: open (page count, or "encrypted"), write a list of (document, page, turn) entries, close; every exception becomes a status code and message. Built for `wasm32-wasi` with Zig 0.17.1 using native WebAssembly exceptions (`-mcpu=generic+exception_handling -fwasm-exceptions`); Zig's WebAssembly C++ runtime has no exception support, so `cxa_exception.cpp`, `cxa_personality.cpp` and `Unwind-wasm.c` from Zig's own LLVM sources are compiled with exceptions and linked first, and a one-line assembly file defines the `__cpp_exception` tag. Objects are compiled one at a time and cached in `engines/pdfedit/build`, so later builds only link.
- The WebAssembly file is 837,893 bytes (257.7 KiB gzipped). Browsers without WebAssembly exception handling (older than Chrome 95, Firefox 100, Safari 15.2) cannot use these three tools.
- Tests: native C tests (merge, reverse order, keep, repeat, a single page smaller than its source, turns on own and copied pages, out-of-range pages and turns, unknown documents, non-PDF and cut-off input, an encrypted PDF, the open-document limit), all on PDFs from Alloo's own PDF writer; unit tests through the JS wrapper (merge 2 + 3 → 5 pages, split 3 → 3 one-page files each holding only its own picture, keep/remove/repeat, `/Rotate` set and added up, password and damaged files, memory not growing over 40 rounds, each output checked for header, `%%EOF` and every cross-reference offset) and for the range, split and name helpers; browser tests on both projects (merge with reordering, a locked PDF blocking merge, split to 3 files and to a ZIP of 3, ranges/keep/remove, locked PDFs on Split and Rotate, rotate all and chosen pages); budget tests for the three pages and the engine size.
- Measured 14.0 KiB (Merge PDFs), 14.6 KiB (Split PDF) and 13.7 KiB (Rotate PDF) gzipped before adding a file, including HTML, CSS and JavaScript.
- Not done: no page thumbnails or previews, no picking pages by clicking, no unlocking or adding passwords, no compressing PDFs. Form fields of pages copied from the second and later PDFs in a merge are not kept as fields. A PDF is held in memory (twice while it is worked on), so very large files may run out of memory on phones.

## Remove image background (plain backgrounds)

- Remove image background: drop one photo (JPG, PNG or WebP, up to 25 MB and 32 megapixels). Alloo finds a plain background (wall, sheet, studio) and removes it. Settings: tolerance, "Smooth edges" (on by default), and the new background: transparent (PNG), white, a chosen colour or a picture (JPG, the picture fills the frame and is cropped evenly). The option "Automatic for people" is shown but not ready yet.
- Check and fix: a preview on a checkerboard, "Show the original", Erase and Keep brushes with a size slider, Undo and Redo (30 steps, 64 MB at most), and Grow / Shrink selection buttons for keyboard use. Brush strokes are kept at full size; changing the tolerance keeps them. Plain notes say when no plain background was found, or when almost everything or almost nothing was removed.
- New C engine `engines/mask` (19 KB, 9 KB gzipped), loaded by the tool's worker on first use: border colours grouped with k-means (up to 3, in Lab; a group must be plain, cover a tenth of the border and reach two sides, so a subject touching one edge is not taken for background), a fill from the border that stops at strong Sobel edges, removal of large background areas closed off by the subject, a guided filter on strips of rows (memory independent of image height; output may overwrite the input), square grow/shrink, removal of specks and small holes, a bilinear mask resize, brush strokes, and the background colour taken out of see-through edge pixels. Fills use a fixed-size queue with a rescan when it is full, so memory stays bounded for any shape. Sources for the first guess are pluggable (`apps/web/src/workers/mask-sources.ts`); a person finder can fill the same mask later and get the same smoothing, brushes and output.
- Tests: native C tests (portrait on a plain and a two-tone backdrop with IoU above 0.99, a subject within the tolerance kept by its edge, closed-off background, a noisy border reported as not plain, the guided filter following the photo's edge and sharpening a blocky mask, in-place equal to out-of-place, grow/shrink/islands, the tiny-queue path, brushes, colour clean-up, preview, hostile sizes and parameters, thin images); unit tests through the wrapper and for the history and layout helpers; browser tests on both projects (transparent PNG with see-through corners and a solid centre, erase/undo/redo, white JPG, grow/shrink undo, a busy photo); a budget test.
- Measured 15.1 KiB gzipped before adding a photo. In Chromium on the development machine, a 12-megapixel (4000 × 3000) photo showed its preview within 2.7 s of being chosen, and the PNG was ready at 2.8 s.
- Not done: no automatic removal for people or busy backgrounds (the next round adds a model). Photo for forms keeps its own white-background step. Grow/shrink is square, not round. A busy or patterned backdrop, or a subject the same colour as the background, needs the brushes. A 32-megapixel photo needs about 250 MB of memory while open.

## Remove image background: Automatic for people

- Added "Automatic for people": choose it and press "Find the person", and MODNet finds the person on this device. The page says first that this downloads 18 MB once (the 13 MB model plus the runtime that runs it, gzipped), then works offline. The files are kept in the Cache API under versioned names and checked with SHA-256 before each use. The matte is worked out at 512 pixels on the long side, scaled back up, and sharpened along the photo's edges at full size by the existing guided filter, so smoothing, grow and shrink, the brushes, undo and new backgrounds all work on top of it.
- Uses the graphics chip (WebGPU) when it supports half-precision shaders, otherwise the processor (WebAssembly SIMD), and says which. If the files cannot be downloaded, the page says so and uses Plain background instead.
- `scripts/fetch-model.mjs` (run by `pnpm build:wasm`) fetches the pinned model, checks it, and copies it and the runtime files into `apps/web/public/models/` with content-hashed names (all under 20 MiB). Nothing model-related loads with the page, and the page stays the same size before a photo is added.
- Measured in Playwright's Chromium on a Ryzen 5 5625U with one thread: 1.0–1.1 s for the model on a 640 × 800 drawing and on a 1024 × 683 photo; 2.6–3.2 s for the first run including the local download, 1.9 s on later runs. The graphics chip path is not measured: headless Chromium here offers no half-precision WebGPU adapter, so it used the processor as designed.
- Checkboxes and radio buttons in Remove image background now sit right beside their words at every width.
- Resize image: added tests that a size typed while photos are still opening is kept and checked after they open. The current code already behaves this way.
- Changed one existing browser test: it asserted that Automatic for people was disabled ("coming next"); it now asserts that it is enabled and not chosen by default.
- Not done yet: speed on phones and on a graphics chip.

## Send files

- Added Send files: choose files (or a folder) and the page shows a 6-digit code, a QR code and a link; on the other device choose Receive files and type the code, or open the link. Files go directly between the two devices over an encrypted WebRTC data channel (ordered, reliable). Each file is sent in 64 KB pieces with backpressure (sending pauses above 4 MB waiting in the connection and resumes at 1 MB), and its SHA-256 is worked out in a worker with the binary engine while it is sent. The receiver keeps the file as Blob parts (never one large buffer), checks the SHA-256 and shows "Verified" with a Save button, or a plain error. Per-file and total progress, MB/s and time left; either side can cancel. Received names lose folders, control and direction characters and reserved names, and are made unique.
- The page says whether the devices are connected over the local network or over the internet, from the candidate pair in use. Only the public STUN servers `stun.l.google.com:19302` and `stun.cloudflare.com:3478` are used, with no relay: when networks block a direct connection the page says "Couldn't connect directly… try the same Wi-Fi." after 30 seconds.
- New pairing server in `services/signaling`, a Cloudflare Worker with one Durable Object per room (WebSocket hibernation) and one per code. Rooms have a 6-digit code and a random 128-bit id for links, hold at most a sender and a receiver, close after 10 minutes without messages, and pass on only offer, answer, ICE and bye messages as JSON up to 16 KB, rate-limited per connection; binary messages close the connection. Creating rooms and looking up codes is rate-limited per address (best effort, per server instance). Only allowed site addresses (`ALLOWED_ORIGINS`) and localhost may use it. Deploy steps are in `docs/DEPLOY.md`; nothing has been deployed.
- The server address is one constant (`https://signal.alloo.app`), overridable at build time with `PUBLIC_SIGNAL_URL`; pages opened from localhost use the local server (`pnpm signal:dev`, port 8789). Only the Send files page adds the server to its Content-Security-Policy `connect-src`. The privacy line under this tool says files go only to the device you connect to.
- A file chosen on the homepage can be handed to Send files.
- Tests: unit tests for the room rules (codes, ids, origins, joining, message checks, rate limits, expiry) and for the page helpers (message framing and validation, name cleaning, pieces, backpressure, progress, connection wording); browser tests on both projects in which two pages in one browser pair through the local Worker (started by the Playwright config) and send two files, one of 5 MB, byte-identical and verified; the QR link; cancelling from either side mid-transfer; a wrong or badly typed code; an expired link; the homepage handoff; a page budget and CSP test.
- Measured 19.9 KB gzipped before adding a file. In headless Chromium on the development machine (two tabs on one computer), a 40 MB file went at about 9–10 MB/s; the 5 MB test took 1.4–3.4 s including connecting and loading the checker.
- `wrangler` is a new development dependency, pinned to 4.172.1 because later versions need Node.js 22.19.
- Not done yet: "Compress before sending" (left out to keep the first version simple); a confirmation on the sending device before files go to whoever entered the code; per-address rate limits shared across server instances; transfers that resume after a dropped connection; saving all received files at once. Speed between two real devices and across networks is not measured.

## Send files: safer pairing

- The sender now decides who gets the files. When a device joins, both screens show the same four words (from a built-in list of 256), made from the SHA-256 of both devices' DTLS fingerprints, sender's first; the sender also sees a rough description of the other device from its browser ("Android phone · Chrome"; only descriptions the page itself can make are shown). Nothing about the files leaves until the sender presses "Send to this device"; then the receiver sees the file list and presses "Receive N files (size)" or "Don't receive". "Not this device" ends the connection and makes a new code. A device that leaves before connecting also gets the sender a new code.
- The file list is announced up front with the number of files and the total size, split into messages of at most 16 KB (a long list used to be one message, which browsers refuse above 256 KB). The receiver checks that the sizes add up and refuses anything over 50 GB or 10,000 files; the sender says so before making a code. Data pieces shrink if the connection only takes smaller messages.
- A slow receiver is no longer flooded: it tells the sender how much it has stored and checked, and the sender stays at most 32 MB ahead.
- After a cancel (or "Not this device"), the connection stays open until the other device has read the message and closed it, or 3 seconds at most; before, it closed after 0.3 s, and a receiver still working through queued data could say "connection lost" instead of "cancelled".
- A file whose SHA-256 doesn't match is never offered for saving and is dropped from memory; its row says "Failed: the file changed on the way". Received names also lose invisible characters (zero-width spaces, word joiners and the like) that could hide part of a name.
- Pairing server: only rooms it made can be joined; rooms are single-use (once a receiver has joined, the code stops working and nobody else may join, even after both leave) and are locked after 20 refused joins; rooms close 30 minutes after they were made at the latest. Wrong codes are counted per address (IPv4, or IPv6 /64) in a new `Guard` Durable Object, 5 a minute, for every server instance. Connection messages are checked field by field (offer only from the sender, answer only from the receiver, sizes and types of every field) and rebuilt from the known fields before they are passed on, so nothing else is reflected; the page checks them again. Five bad messages close the connection. Requests from this computer (local development and browser tests) skip the rooms-per-minute limit. `wrangler.toml` has a new binding and migration `v2`; see `docs/DEPLOY.md`, which now also explains how Send files stays safe.
- Changed three existing browser tests: they now press "Send to this device" and "Receive…" before the transfer, as every transfer now needs both; all their checks are unchanged. New tests: unit tests for the words, fingerprints, device descriptions, new messages, limits, list splitting, piece sizes, names, and for the server's message rebuilding, single-use rooms, locking, code use, wrong-code limits, address grouping and room lifetime; browser tests on both projects that nothing (not even a file name) reaches the receiver before the sender says yes, that both screens show the same words, that the code stops working once paired, that "Not this device" makes a new code, and that the receiver can decline.
- Measured 23.8 KB gzipped before adding a file (was 19.9 KB).
- Not done yet: codes are still six digits (the existing tests fix that format); the other device's public IP address is still visible to it while connecting, before the sender says yes (there is no relay); received files are kept by the browser until saved, so very large transfers need that much space on the receiving device; a device that never says what it is leaves the sender waiting until Cancel.

## Project documentation

- Rewrote the README with every available tool, what is stored on the device, when the network is used, and the build steps. Added `docs/ARCHITECTURE.md` (tool registry, workers, engines, budgets, security, tests) and `CONTRIBUTING.md` (how to add a tool or an engine).
- Not done: no screenshots, and no Hindi version.

## Barcode generator

- Make Code 128, EAN-13 and UPC-A barcodes on this device. EAN-13 and UPC-A check the last digit and add it when left out.
- Preview the barcode in black and white, choose whether to show the text under the bars, and save it as SVG or PNG. Barcode generator and QR code generator link to each other and share the file-saving helper.
- Measured 13.2 KB gzipped, including HTML, CSS and JavaScript.
- Not done: other barcode kinds (EAN-8, Code 39, ITF), making many barcodes at once, and choosing the size. Not tried with a handheld shop scanner; the tests read the bars back from the saved picture.

## Colour converter

- Pick a colour or type HEX, RGB, HSL, OKLCH or CMYK. Copy any format. OKLCH colours outside the screen range are made less vivid and the page says when that happens.
- Try text and background colours together, swap them, and see the contrast ratio and pass or fail ratings for normal and large text. All conversions and checks run on this device.
- Not done: see-through colours, colour names such as "red", and picking a colour from a photo. CMYK is a simple estimate without print shop profiles, and its whole percentages can be one or two steps off when converted back.

## Photo colour picker

- Pick a spot in a photo with the pointer, arrow keys or pixel coordinates. See a close-up and copy the HEX, RGB or HSL value.
- See the photo's main colours and their estimated shares. Copy individual codes or the whole list. Photo processing stays on this device.
- Not done: picking from the screen outside the photo, OKLCH and CMYK values here (Colour converter has them), and saving the palette as a file. Shares are estimates from a smaller copy of the photo.

## Rotate or flip image

- Turn or mirror photos on this device with a live preview. Apply changes to all photos or just the wide or tall ones, and download the changed photos individually or in a ZIP.
- JPG, PNG and WebP keep their file types. GIF and BMP are saved as a single PNG picture. Saved photos leave out hidden details such as location.
- Not done: turning by any angle, turning a JPG without saving it again, and keeping animation.
## Video to GIF and Trim audio

- Video to GIF: choose, drop or paste one video (MP4, MOV, M4V, WebM, MKV, AVI or GIF; H.264, H.265, VP8, VP9, MPEG-4 Part 2, Motion JPEG or GIF inside). It plays in the page; type the start and end, or press "Start here" / "End here" while it plays. Choose the width (320 to 800 pixels, or the video's own), frames a second (5 to 25), colours (256, 128, 64 or 32) and shading (smooth, dotted pattern or none). The page shows the length, pixel size and frame count, and an estimated file size worked out by really making the first 2 seconds with the same settings and scaling up. Videos that store a turn (as phones do when held sideways) are turned the right way up; this is not yet tested with real phone videos. A GIF is never wider than the video. Up to 60 seconds per GIF, and settings that would need more than 384 MB of frames are refused with a plain message.
- Trim audio: choose, drop or paste one sound file (MP3, M4A, AAC, WAV, OGG, Opus, FLAC, or the sound of a WebM or MP4). The waveform is drawn from the decoded samples (1,200 minimum/maximum pairs over all channels); drag either edge on it, or type the start and end; "Play the kept part" plays just that part. Fade in and fade out. Save as: "Same as the original" copies the sound untouched (no quality loss) for MP3, M4A, AAC, Ogg Vorbis, Opus and WebM; WAV and FLAC are cut to the exact sample; with fades, M4A, Opus, WAV and FLAC are made again in their own format. Or choose WAV, FLAC, M4A (AAC) or Opus. MP3 with fades needs another format (there is no MP3 encoder in the LGPL build), and the page says so.
- Both tools work in a worker. The engine loads when the first file is added; the input file is never read whole: the engine reads it 64 KB at a time by offset, so files larger than the browser's WebAssembly memory can be cut when the sound is copied. Results are collected outside the engine and given as a Blob. "Stop" ends the work at once. Files the engine cannot open, files with no video or no sound, damaged files and settings that do not fit get plain messages.
- New C engine `engines/media`: FFmpeg 9.1 (libavutil, libavcodec, libavformat, libavfilter, libswscale, libswresample) built as LGPL only, with a curated list of demuxers, decoders, encoders, muxers and filters (see `docs/DEPENDENCIES.md`, which also explains how to rebuild or relink it). The source is fetched at build time from ffmpeg.org and checked against its SHA-256 (`scripts/fetch-ffmpeg.mjs`); FFmpeg's own `configure` was run once with `engines/media/config/configure.sh` and its output is committed, so builds need only Node.js and Zig. `scripts/ffmpeg.mjs` reads FFmpeg's Makefiles to list the 502 source files, compiles each once with `zig cc` for `wasm32-wasi` (`-Os`, no threads, no assembly) and caches the objects in `engines/media/build`. Alloo's own `alloo_media.c` uses only FFmpeg's public API: probe (JSON description), GIF (decode → trim → turn upright → fps → scale → palettegen/paletteuse → GIF encoder), audio (stream copy by packets, or decode → atrim → afade → aresample → encode) and peaks. Output files carry no software tags. `tsconfig.json` now leaves out `engines/*/third_party` (FFmpeg's source contains `.ts` test files that are MPEG transport streams).
- The WebAssembly file is 4,704,439 bytes (1.5 MB gzipped). Measured in Node.js 22 on the development machine (Ryzen 5 5625U, one thread) with 10-second 1280 × 720 clips recorded in Chromium: decoding ran at about 3× real time for VP8 and H.264 and 2× for VP9; a 5-second, 480-pixel, 15-frames-a-second GIF took 7 to 21 s depending on shading and machine load (dotted pattern and none are faster than smooth). In Chromium the 3-second GIF in the page took 7.7 s, and the estimate said 2.65 MB for a 2.71 MB result.
- Tests: native C tests (probe; peaks of a quiet and a loud half; a WAV cut to the exact sample and its first sample; fades silent at both ends and full in the middle; FLAC, M4A and Opus made and read back with the right lengths; M4A and Opus cut again by copying; copying 2 s from the middle of a 2-minute M4A reading under half the file in reads of at most 64 KB; GIF size, frame rate and length, never wider than the video; every setting out of range; past the end; junk, empty and unreadable input; every cut-off length of a WAV header and every header byte changed to 5 values; stopping from the progress callback; 200 rounds), unit tests through the JS wrapper (the same ground, plus progress, memory not growing over 40 rounds, output assembled from writes by offset) and for the page helpers (times, ranges, GIF sizes and limits, names, format choices); browser tests on both projects (a WebM recorded from a canvas in the page turned into a 320 × 240 GIF with the right number of frames, the estimate shown, the preview playing, and the engine not loaded before a file; a GIF made from a GIF; no video; a file that is not a video; a WAV cut to exactly 66,150 samples; dragging the start on the waveform; fades and FLAC; fades longer than the clip refused; an Opus WebM recorded in the page copied as WebM, and "same" becoming Opus with a fade; a file with no sound); a budget test for both pages and the engine size.
- Measured 16.5 KB (Video to GIF) and 16.9 KB (Trim audio) gzipped before adding a file, including HTML, CSS and JavaScript.
- Changed one existing browser test: "searching for a planned tool says it is coming" searched for "video to gif", which is now available; it now searches for "pdf pages to pictures" and expects PDF to images, still planned (that planned tool gained the keywords "pages" and "pictures"). Its checks are otherwise unchanged.
- Not done yet: no MP3 output (no LGPL MP3 encoder); GIFs are made in one go, so long or large ones need a lot of memory and time (making colours from all frames keeps them all); no threads or SIMD, so the GIF step is slow on long clips; videos in AV1, ProRes and other kinds not listed are not opened; WAV files deeper than 16 bits are saved as 16-bit WAV when cut ("Same as the original" or WAV) — use FLAC to keep 24 bits; copied cuts start and end on whole packets (about 20–50 ms for compressed sound); no speed measurements on phones.

## Smaller pages

- Every tool page carried the styles of all tools and the security hashes of all pages, and grew each time a tool was added. Each tool now has its own page file, and each page's Content-Security-Policy lists only its own styles and scripts. The HTML of Send files went from 11.4 KB to 5.2 KB gzipped, Word counter from 10.8 KB to 4.9 KB. Screenshots of all 48 addresses, in light at 1000 px and dark at 360 px, are identical before and after.

## Resize image: typing while a photo opens

- If a photo finished opening just as someone clicked into Width or Height, their number was added to the end of the photo's own size (1200 and 600 became 1200600). The filled-in number is now selected, so typing replaces it.

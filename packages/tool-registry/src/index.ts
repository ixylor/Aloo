import { rankTools } from "./search";

export interface Category {
  id: string;
  name: string;
  description: string;
  icon: string;
}

export interface ToolMeta {
  id: string;
  name: string;
  description: string;
  category: string;
  route: string;
  keywords: string[];
  inputs: string[];
  outputs: string[];
  engine: "none" | "binary" | "image" | "pdf" | "archive" | "crypto" | "qr" | "media" | "ocr";
  batch: boolean;
  offline: boolean;
  status: "available" | "soon";
  related: string[];
  popular?: boolean;
  icon: string;
}

export const categories: Category[] = [
  { id: "images", name: "Photos and pictures", description: "Resize, crop, and convert pictures.", icon: "M3 4h18v16H3z M3 17l5-5 4 4 4-5 5 6 M8 8h.01" },
  { id: "pdf", name: "PDFs", description: "Work with PDF documents.", icon: "M6 2h8l4 4v16H6z M14 2v5h4 M9 12h6m-6 4h6" },
  { id: "files", name: "Files", description: "Check, compare, split, and join files.", icon: "M3 6h7l2 3h9v11H3z" },
  { id: "security", name: "Passwords and locks", description: "Protect files and make strong passwords.", icon: "M12 2l8 3v6c0 5-3 8-8 11-5-3-8-6-8-11V5z M9 12l2 2 4-4" },
  { id: "text", name: "Text", description: "Clean up, count, and convert text.", icon: "M4 6h16M4 10h12M4 14h16M4 18h10" },
  { id: "everyday", name: "Everyday", description: "Do quick calculations and conversions.", icon: "M5 3h14v18H5z M8 7h8 M8 12h2m4 0h2m-8 4h2m4 0h2" },
];

type ToolDetails = [
  id: string, name: string, description: string, category: string, keywords: string,
  input: string, output: string, engine: ToolMeta["engine"],
  batch?: boolean, popular?: boolean, related?: string,
];

const planned: ToolDetails[] = [
  ["compress-image", "Compress image", "Make a photo smaller so it fits an upload limit.", "images", "kb 20kb 50kb 100kb reduce size smaller photo jpg jpeg compress", "image", "image", "image", true, true, "resize-image photo-for-forms convert-image"],
  ["resize-image", "Resize image", "Change the width and height of a photo.", "images", "pixels dimensions scale", "image", "image", "image", true, true, "compress-image photo-for-forms crop-image"],
  ["convert-image", "Convert image", "Change the file type of one or more pictures.", "images", "jpg jpeg png webp avif format", "image", "image", "image", true, false, "compress-image resize-image remove-exif"],
  ["crop-image", "Crop image", "Keep the part of the picture you want.", "images", "trim picture aspect ratio", "image", "image", "image", false, false, "resize-image photo-for-forms compress-image adjust-image"],
  ["split-image", "Split a picture", "Cut a picture into numbered parts and save them one at a time or together.", "images", "split grid instagram 3x3 cut puzzle parts", "image", "image zip", "none", false, false, "crop-image join-images"],
  ["join-images", "Join pictures", "Put pictures side by side or one below the other.", "images", "join merge combine side by side vertical photos into one", "image", "jpg png", "none", true, false, "split-image collage-maker"],
  ["round-image", "Round and shaped photos", "Make a round photo, soften its corners or cut it into a shape.", "images", "round circle photo dp profile rounded corners heart shape", "image", "png", "none", false, false, "crop-image convert-image"],
  ["meme-maker", "Meme maker", "Add words to the top or bottom of a picture, or put them in a white strip.", "images", "meme maker text on photo caption funny status", "image", "jpg png", "none", false, false, "social-size watermark-image crop-image"],
  ["social-size", "Fit a photo for social media", "Fit a whole photo into a post, story or profile picture, or cut it to fill the space.", "images", "instagram whatsapp dp status youtube thumbnail facebook size without crop square fit", "image", "jpg", "none", false, false, "crop-image resize-image meme-maker"],
  ["blur-background", "Blur the background", "Soften the background of a photo while keeping the person sharp.", "images", "blur background portrait bokeh photo soft", "image", "jpg", "image", false, false, "remove-background social-size adjust-image"],
  ["hide-details", "Hide part of a picture", "Cover ID numbers, faces, addresses or number plates before sharing a picture.", "images", "hide blur cover mask aadhaar number masked face number plate censor pixelate black out redact", "image", "image", "none", false, false, "crop-image id-card-print remove-exif"],
  ["rotate-flip-image", "Rotate or flip image", "Turn or mirror one or more photos.", "images", "rotate turn flip mirror sideways upside down straighten orientation", "image", "image", "none", true, false, "crop-image resize-image"],
  ["adjust-image", "Adjust image", "Brighten photos, change their colours, soften them, or bring out details.", "images", "adjust brightness contrast saturation blur sharpen grayscale black white photo editor filter enhance", "image", "image", "none", true, false, "crop-image rotate-flip-image compress-image watermark-image"],
  ["watermark-image", "Watermark image", "Add text or a logo to JPG, PNG, and WebP photos.", "images", "watermark logo text stamp copyright name photo protect studio shop photoshop", "image", "image", "none", true, false, "adjust-image compress-image joint-photo"],
  ["image-color-picker", "Photo colour picker", "Pick a colour from a photo and see its main colours.", "images", "color colour picker eyedropper palette hex photo swatch", "image", "text", "none", false, false, "color-converter crop-image"],
  ["photo-for-forms", "Photo for forms", "Size a passport photo or signature for an exam or job form.", "images", "passport signature exam ssc upsc pan kb ibps", "image", "jpg", "image", false, true, "joint-photo signature-cleaner passport-photo-sheet compress-image crop-image resize-image"],
  ["photo-check", "Check a photo for a form", "See if a photo matches a form’s rules before uploading it.", "images", "photo check size kb pixel ssc upsc ibps form rules signature", "image", "text", "image", false, false, "photo-for-forms compress-image resize-image"],
  ["joint-photo", "Joint photo or signature", "Put two people, a photo and signature, or a name and date into one form photo.", "images", "joint photo couple marriage registration joint account photo signature join merge combine name date dob exam form ssc csc cyber cafe", "image", "jpg", "none", false, true, "photo-for-forms passport-photo-sheet compress-image signature-cleaner"],
  ["signature-cleaner", "Signature and thumb print", "Clean and size a photo of a signature or thumb print for a form.", "images", "signature sign clean background white thumb impression fingerprint angutha hastakshar resize kb transparent png exam form ssc upsc csc cyber cafe", "image", "jpg png", "none", false, false, "joint-photo photo-for-forms compress-image"],
  ["signature-maker", "Signature maker", "Draw your signature and save it as a picture for a form.", "images", "signature maker draw sign online digital sign pad", "drawing", "png jpg", "none", false, false, "signature-cleaner photo-for-forms compress-image photo-check"],
  ["photo-dpi", "Check and change photo DPI", "See how big a photo will print and change its DPI.", "images", "dpi 300 200 change resolution print size ppi", "image", "jpg png", "none", false, false, "photo-for-forms photo-check compress-image signature-cleaner"],
  ["increase-image-size", "Make a photo file bigger", "Make a photo meet a form’s minimum file size.", "images", "increase image size kb bigger minimum 20kb 50kb 100kb enlarge", "image", "jpg", "none", false, false, "photo-check photo-for-forms compress-image signature-cleaner"],
  ["passport-photo-sheet", "Passport photo sheet", "Print true-size passport photos on a sheet you can cut.", "images", "passport photo sheet print 4x6 a4 35x45 studio photoshop stamp visa size copies cyber cafe csc", "image", "jpg pdf zip", "pdf", true, true, "print-photos photo-for-forms remove-background images-to-pdf id-card-print"],
  ["print-photos", "Print photos", "Put several photos on a page or print them at an exact size.", "images", "print photos multiple per page a4 4x6 5x7 collage sheet album studio photoshop csc cyber cafe", "image", "jpg pdf zip", "pdf", true, true, "passport-photo-sheet id-card-print images-to-pdf collage-maker"],
  ["id-card-print", "ID card print", "Print both sides of an ID card at card size from photos or the official PDF.", "images", "id card print pdf aadhaar aadhar e-aadhaar pan e-pan voter ayushman ration licence front back pvc a4 xerox photocopy csc cyber cafe", "image pdf", "jpg pdf zip", "pdf", true, true, "passport-photo-sheet images-to-pdf photo-for-forms"],
  ["remove-exif", "Remove photo details", "Remove hidden details like the location where a photo was taken.", "images", "exif metadata gps location privacy", "image", "image", "binary", true, false, "convert-image compress-image"],
  ["favicon-maker", "Favicon maker", "Make a favicon, the small picture on a browser tab, from your own image.", "images", "favicon icon ico website tab apple touch manifest png to ico", "image", "ico png zip", "none", false, false, "resize-image convert-image crop-image"],
  ["collage-maker", "Collage maker", "Arrange several photos in one picture and save it as JPG or PNG.", "images", "collage photo grid join combine pictures together instagram layout frame", "image", "jpg png", "none", true, false, "print-photos joint-photo crop-image"],
  ["file-type-detector", "Find file type", "Find out what kind of file you have, even if its name looks wrong.", "files", "extension signature identify mime what file is this wrong unknown format magic", "file", "file-type", "binary", true, true, "checksum hex-viewer"],
  ["checksum", "File checksum", "Make a checksum to check whether a file has changed.", "files", "sha256 sha-256 sha-1 sha-512 crc32 hash verify", "file", "text", "binary", true, false, "file-type-detector compare-files encrypt-file"],
  ["compare-files", "Compare two files", "Check whether two files match and see where they differ.", "files", "binary difference bytes match", "file", "comparison", "binary", false, false, "checksum hex-viewer"],
  ["hex-viewer", "Look inside a file", "See the raw bytes inside a file, in hex and as text.", "files", "hex viewer dump binary bytes inspect hexadecimal offset", "file", "text", "none", false, false, "file-type-detector compare-files"],
  ["split-file", "Split file", "Break a large file into smaller parts that are easier to send or store.", "files", "parts chunks divide pieces 001", "file", "file", "none", false, false, "join-files"],
  ["zip-files", "Zip files", "Pack files or a whole folder into one ZIP archive.", "files", "archive compress folder pack zip", "file", "zip", "archive", true, false, "extract-zip split-file"],
  ["extract-zip", "Extract ZIP", "Open a ZIP archive and save the files inside.", "files", "unzip unpack open zip archive", "zip", "file", "archive", false, false, "zip-files file-type-detector"],
  ["rename-files", "Rename many files", "Change the names of several files and download the copies in one ZIP.", "files", "rename many files bulk batch photos number prefix", "file", "zip", "archive", true, false, "duplicate-files zip-files"],
  ["duplicate-files", "Find duplicate files", "Find files with the same contents and see how much space the extra copies take.", "files", "duplicate same files find copies clean space photos", "file", "text", "binary", true, false, "rename-files compare-files checksum"],
  ["join-files", "Join file parts", "Put the parts of a split file back together.", "files", "parts chunks combine merge pieces 001", "file", "file", "none", false, false, "split-file"],
  ["encrypt-file", "Lock a file", "Protect a file with a password before sharing it.", "security", "encrypt secure aes privacy", "file", "encrypted-file", "crypto", false, true, "decrypt-file password-generator"],
  ["decrypt-file", "Unlock a file", "Open a file locked with Alloo using its password.", "security", "decrypt open aes password", "encrypted-file", "file", "crypto", false, false, "encrypt-file"],
  ["word-counter", "Word counter", "Count words, characters, lines, sentences, and paragraphs.", "text", "length characters count essay", "text", "stats", "none", false, true, "case-converter remove-duplicate-lines"],
  ["case-converter", "Change text case", "Switch text to uppercase, lowercase, title case, and more.", "text", "uppercase lowercase title sentence camel snake kebab", "text", "text", "none", false, false, "word-counter sort-text"],
  ["json-formatter", "Format JSON", "Tidy up JSON so it’s easier to read, or make it smaller.", "text", "indent minify pretty validate", "json", "json", "none", false, false, "json-to-csv csv-to-json"],
  ["csv-to-json", "CSV to JSON", "Turn spreadsheet rows from a CSV file into JSON.", "text", "spreadsheet table convert", "csv", "json", "none", false, false, "json-to-csv json-formatter"],
  ["csv-viewer", "View and clean a CSV", "Open a table, sort or find rows, and save a clean copy for Excel or another spreadsheet.", "text", "csv viewer open excel table clean sort filter remove duplicates tsv", "csv", "csv tsv", "none", false, false, "csv-to-json json-to-csv text-encoding"],
  ["json-to-csv", "JSON to CSV", "Turn a JSON list into a CSV file you can open in a spreadsheet.", "text", "spreadsheet table convert", "json", "csv", "none", false, false, "csv-to-json json-formatter"],
  ["base64", "Base64 encoder", "Turn text into Base64 or decode it back to readable text.", "text", "decode encode unicode", "text", "text", "none", false, false, "url-encode"],
  ["url-encode", "URL encoder", "Make text safe to use in a link or turn it back into readable text.", "text", "decode percent escape link", "text", "text", "none", false, false, "base64 qr-code-generator"],
  ["remove-duplicate-lines", "Remove duplicate lines", "Keep one copy of each line in a list.", "text", "dedupe unique repeated", "text", "text", "none", false, false, "sort-text word-counter"],
  ["sort-text", "Sort text", "Put lines in alphabetical or number order.", "text", "alphabetize list natural reverse", "text", "text", "none", false, false, "remove-duplicate-lines"],
  ["text-compare", "Compare text", "See which lines were added or removed between two versions.", "text", "diff changes lines", "text", "comparison", "none", false, false, "compare-files sort-text"],
  ["kruti-dev-to-unicode", "Kruti Dev to Unicode", "Change old Hindi typed in the Kruti Dev font to Unicode Hindi, or back.", "text", "kruti dev krutidev 010 unicode mangal hindi font convert remington typing csc", "text", "text", "none", false, false, "clean-text typing-test word-counter"],
  ["text-encoding", "Fix unreadable text", "Try another way to read a text file with garbled letters, then save a readable copy.", "text", "encoding utf-8 unreadable garbled text ansi unicode convert question marks", "text", "text", "none", false, false, "kruti-dev-to-unicode clean-text csv-viewer"],
  ["clean-text", "Clean up text", "Fix text pasted from PDFs, WhatsApp or websites: join broken lines, remove extra spaces and hidden characters.", "text", "clean tidy fix broken lines line breaks extra spaces invisible characters zero width quotes paste pdf whatsapp format", "text", "text", "none", false, false, "pdf-to-text remove-duplicate-lines word-counter"],
  ["password-generator", "Password generator", "Make a random password using the characters you choose.", "security", "random strong secure", "options", "text", "crypto", false, true, "encrypt-file uuid-generator"],
  ["uuid-generator", "UUID generator", "Make a random ID for a record or project.", "everyday", "guid random identifier", "options", "text", "crypto", false, false, "password-generator"],
  ["percentage-calculator", "Percentage calculator", "Work out a percentage or see how much a number changed.", "everyday", "percent discount increase decrease", "number", "number", "none", false, false, "unit-converter age-calculator gst-calculator emi-calculator marks-percentage amount-in-words cash-counter"],
  ["gst-calculator", "GST calculator", "Add GST to a price, take it out of a total, or see the tax split.", "everyday", "gst tax bill cgst sgst igst invoice", "number", "number", "none", false, false, "emi-calculator amount-in-words cash-counter percentage-calculator"],
  ["emi-calculator", "EMI and interest calculator", "Work out monthly loan payments, simple interest, or compound interest.", "everyday", "emi loan interest home car byaj", "number", "number", "none", false, false, "gst-calculator percentage-calculator"],
  ["marks-percentage", "Marks and CGPA to percentage", "Turn marks or CGPA into a percentage, or work out a score with negative marking.", "everyday", "cgpa sgpa percentage marks negative marking exam cbse", "number", "number", "none", false, false, "percentage-calculator"],
  ["amount-in-words", "Amount in words", "Write a rupee amount in English or Hindi for a cheque or receipt.", "everyday", "rupees words lakh crore cheque shabdon mein", "number", "text", "none", false, false, "cash-counter gst-calculator percentage-calculator"],
  ["cash-counter", "Cash counter", "Count notes and coins, compare with the amount you expect, and print the count.", "everyday", "cash note count denomination galla", "number", "number text", "none", false, false, "amount-in-words gst-calculator percentage-calculator"],
  ["resume-maker", "Resume maker", "Make a resume in English or Hindi and print it or save it as a PDF.", "everyday", "resume cv job naukri biodata", "text", "pdf", "none", false, false, "marriage-biodata"],
  ["typing-test", "Typing test", "Practise typing in English or Hindi for government job tests and see your speed and mistakes.", "everyday", "typing test speed wpm hindi english inscript mangal ssc chsl cpct steno clerk", "text", "stats", "none", false, false, "word-counter marks-percentage"],
  ["marriage-biodata", "Marriage biodata maker", "Make a marriage biodata in English or Hindi and print it or save it as a PDF.", "everyday", "shaadi vivah biodata marriage rishta kundli", "text", "pdf", "none", false, false, "resume-maker"],
  ["visiting-cards", "Visiting card maker", "Fill in your details, choose a design, and print ten visiting cards on each A4 sheet.", "everyday", "visiting card business card name card print shop vcard", "text", "pdf", "qr", true, false, "labels qr-code-generator"],
  ["rate-list", "Shop rate list", "Type your services and prices and print an A4 list for the counter.", "everyday", "rate list price list shop csc services menu card print", "text", "pdf", "none", false, false, "visiting-cards labels"],
  ["labels", "Name stickers and address labels", "Paste a list, choose a label size, and print on A4 sticker sheets or plain paper.", "everyday", "label sticker name slip address envelope school book print sheet", "text", "pdf", "none", true, false, "print-photos qr-code-generator"],
  ["age-calculator", "Age calculator", "Find your age on any date in years, months, and days.", "everyday", "birthday date days calendar", "date", "stats", "none", false, false, "percentage-calculator age-limit"],
  ["age-limit", "Exam age limit check", "Check your age against an exam notice and see which birth dates fit.", "everyday", "age limit exam eligibility cut off date relaxation ssc upsc bank dob", "date", "stats", "none", false, false, "age-calculator exam-countdown"],
  ["random-picker", "Random picker", "Pick names or items, make even teams, or draw a random number.", "everyday", "random name picker lucky draw team maker number", "text", "text number", "none", false, false, "timer remove-duplicate-lines"],
  ["timer", "Timer and stopwatch", "Set a countdown with a sound or time yourself and mark laps.", "everyday", "timer stopwatch countdown clock lap exam", "number", "stats", "none", false, false, "exam-countdown typing-test random-picker"],
  ["exam-countdown", "Exam countdown", "See how many days are left until each of your exams.", "everyday", "exam countdown days left date reminder", "date", "stats", "none", false, false, "age-limit timer marks-percentage"],
  ["unit-converter", "Unit converter", "Convert lengths, weights, temperatures, and file sizes.", "everyday", "length weight mass temperature data", "number", "number", "none", false, false, "percentage-calculator"],
  ["color-converter", "Colour converter", "Convert colour codes and check how easy text is to read.", "everyday", "color colour hex rgb hsl oklch cmyk contrast picker", "text", "text", "none", false, false, "unit-converter image-color-picker"],
  ["send-files", "Send files", "Send files from one device to another, directly, with a 6-digit code.", "files", "share transfer phone computer pc laptop mobile receive wifi airdrop nearby", "file", "file", "binary", true, false, "zip-files checksum split-file"],
  ["qr-code-generator", "QR code generator", "Make a QR code for text, a link, Wi-Fi, a phone number, email, a UPI payment, or a contact.", "everyday", "barcode scan url upi payment pay shop bhim contact vcard visiting card", "text", "image", "qr", false, true, "url-encode barcode-generator"],
  ["barcode-generator", "Barcode generator", "Make a barcode for text or a product number and save it as a picture.", "everyday", "barcode code128 ean upc product label isbn sku", "text", "image", "none", false, false, "qr-code-generator"],
];

const soon: ToolDetails[] = [
  ["merge-pdf", "Merge PDFs", "Combine several PDF documents into one.", "pdf", "combine join pdfs documents together one file", "pdf", "pdf", "pdf", true, true, "split-pdf rotate-pdf images-to-pdf"],
  ["split-pdf", "Split PDF", "Save PDF pages as separate documents.", "pdf", "extract pages remove delete keep separate page range", "pdf", "pdf", "pdf", false, false, "merge-pdf rotate-pdf"],
  ["images-to-pdf", "Images to PDF", "Put photos together into a PDF document.", "pdf", "jpg jpeg png webp photos pictures scan convert a4 document", "image", "pdf", "pdf", true, false, "scan-to-pdf compress-image convert-image resize-image"],
  ["scan-to-pdf", "Scan to PDF", "Straighten and clean photos of papers, then save one PDF that fits your upload limit.", "pdf", "scan scanner camscanner document paper photo camera phone pdf a4 straighten crop clean kb marksheet certificate csc cyber cafe", "image", "pdf", "pdf", true, true, "images-to-pdf merge-pdf id-card-print"],
  ["rotate-pdf", "Rotate PDF", "Turn sideways PDF pages the right way up.", "pdf", "orientation pages turn sideways upside down landscape portrait", "pdf", "pdf", "pdf", false, false, "merge-pdf split-pdf"],
  ["unlock-pdf", "Unlock PDF", "Open a password-protected PDF with its password and save a copy without it.", "pdf", "password remove decrypt open protected locked secured e-aadhaar aadhaar aadhar e-pan pan bank statement restrictions print copy csc cyber cafe", "pdf", "pdf", "pdf", false, false, "protect-pdf merge-pdf split-pdf"],
  ["protect-pdf", "Protect PDF", "Lock a PDF with a password before you share it.", "pdf", "password encrypt secure lock aes privacy restrict printing copying", "pdf", "pdf", "pdf", false, false, "unlock-pdf pdf-remove-details encrypt-file"],
  ["repair-pdf", "Repair PDF", "Fix a damaged PDF that will not open properly.", "pdf", "fix broken corrupt corrupted damaged recover error cannot open xref", "pdf", "pdf", "pdf", false, false, "unlock-pdf merge-pdf split-pdf"],
  ["pdf-remove-details", "Remove PDF details", "Remove the author, title, dates and other hidden details from a PDF.", "pdf", "metadata author title properties privacy clean info xmp producer creator", "pdf", "pdf", "pdf", false, false, "protect-pdf remove-exif"],
  ["compress-pdf", "Compress PDF", "Make a PDF smaller, down to a size you choose such as 200 KB.", "pdf", "reduce shrink smaller size kb mb under 100kb 200kb 500kb 1mb email upload form scan photos csc cyber cafe", "pdf", "pdf", "pdf", false, false, "merge-pdf split-pdf compress-image"],
  ["organize-pdf", "Organize PDF pages", "See every page, then reorder, delete or add pages.", "pdf", "organise arrange reorder sort move delete pages thumbnails", "pdf", "pdf", "pdf", false, false, "merge-pdf split-pdf rotate-pdf"],
  ["flatten-pdf", "Flatten PDF", "Make filled forms and comments part of the page, so they can't be changed.", "pdf", "flatten form fields fillable fill annotations comments final lock print merge layers", "pdf", "pdf", "pdf", false, false, "protect-pdf compress-pdf organize-pdf"],
  ["pdf-extract-images", "Save pictures from a PDF", "Save the photos and pictures inside a PDF as image files.", "pdf", "extract images pictures photos jpg png get pull out export embedded logo scan", "pdf", "image", "pdf", false, false, "pdf-to-images compress-pdf images-to-pdf"],
  ["pdf-to-text", "PDF to text", "Copy the words out of a PDF as plain text or Markdown.", "pdf", "txt extract copy words text from convert markdown md hindi unicode", "pdf", "txt md", "pdf", false, false, "pdf-to-images clean-text split-pdf"],
  ["ocr-pdf", "OCR PDF", "Make a scanned PDF searchable, so you can find and copy its words. Reads English and Hindi.", "pdf", "ocr scan scanned searchable search find copy select text read recognise recognize words hindi english picture image to text convert", "pdf", "pdf txt", "ocr", false, false, "pdf-to-text image-to-text compress-pdf"],
  ["image-to-text", "Image to text", "Copy the words from a photo, scan or screenshot. Reads English and Hindi.", "images", "ocr photo picture screenshot scan text copy words read recognise recognize extract jpg jpeg png webp hindi english", "image", "txt", "ocr", false, false, "ocr-pdf pdf-to-text clean-text"],
  ["pdf-to-word", "PDF to Word", "Turn a PDF into a Word file you can edit, with its paragraphs, tables and pictures.", "pdf", "docx doc word convert edit editable office microsoft document hindi unicode scan scanned", "pdf", "docx", "pdf", false, false, "pdf-to-excel pdf-to-text ocr-pdf"],
  ["pdf-to-excel", "PDF to Excel", "Put the tables in a PDF into an Excel sheet, with numbers kept as numbers.", "pdf", "xlsx xls excel spreadsheet sheet table tables convert data bank statement office microsoft numbers rupees", "pdf", "xlsx", "pdf", false, false, "pdf-to-word pdf-to-text ocr-pdf"],
  ["pdf-to-powerpoint", "PDF to PowerPoint", "Turn each page of a PDF into a PowerPoint slide.", "pdf", "pptx ppt powerpoint slides presentation convert office microsoft deck", "pdf", "pptx", "pdf", false, false, "pdf-to-images pdf-to-word"],
  ["watermark-pdf", "Add watermark to PDF", "Put text or a logo across PDF pages, such as CONFIDENTIAL or your shop name.", "pdf", "watermark stamp confidential draft copy logo", "pdf", "pdf", "pdf", false, false, "page-numbers-pdf protect-pdf watermark-image"],
  ["page-numbers-pdf", "Add page numbers", "Number the pages of a PDF, such as Page 1 of 9, or add Bates numbers for legal files.", "pdf", "page numbers numbering footer header bates legal pagination", "pdf", "pdf", "pdf", false, false, "watermark-pdf organize-pdf merge-pdf"],
  ["crop-pdf", "Crop PDF", "Trim the edges of PDF pages, such as white margins or a scanner's black border.", "pdf", "crop trim cut margins edges border", "pdf", "pdf", "pdf", false, false, "rotate-pdf pages-per-sheet organize-pdf"],
  ["redact-pdf", "Hide parts of a PDF", "Cover ID numbers, names or amounts and remove them from the copy you share.", "pdf", "redact hide black out cover remove text aadhaar number bank statement censor", "pdf", "pdf", "pdf", false, false, "crop-pdf hide-details pdf-remove-details"],
  ["pages-per-sheet", "Pages per sheet", "Print 2, 4 or more PDF pages on each sheet of paper to save paper and ink.", "pdf", "n-up nup 2 up 4 up two pages per sheet print handout save paper", "pdf", "pdf", "pdf", false, false, "crop-pdf page-numbers-pdf merge-pdf"],
  ["sign-pdf", "Sign and write on a PDF", "Put your signature, words, dates and ticks on a PDF.", "pdf", "sign pdf signature esign fill form write text on pdf date tick add text", "pdf", "pdf", "pdf", false, false, "signature-maker redact-pdf watermark-pdf"],
  ["compare-pdf", "Compare two PDFs", "See what changed between two PDFs.", "pdf", "compare pdf difference changes", "pdf", "text", "pdf", false, false, "compare-files text-compare"],
  ["pdf-to-images", "PDF to images", "Save each page of a PDF as a picture.", "pdf", "jpg jpeg png webp convert pages pictures photo image dpi print", "pdf", "image", "pdf", true, false, "images-to-pdf split-pdf compress-pdf"],
  ["remove-background", "Remove image background", "Remove the background from a photo.", "images", "transparent cutout bg png erase white background change backdrop", "image", "image", "image", false, false, "photo-for-forms crop-image compress-image"],
  ["video-to-gif", "Video to GIF", "Turn a short video clip into an animated picture.", "files", "animation convert mp4 webm mov clip meme animated gif maker", "video", "gif", "media", false, false, "trim-audio compress-image"],
  ["trim-audio", "Trim audio", "Keep just the part of a sound recording you want.", "files", "cut clip mp3 m4a wav ogg opus flac song ringtone fade shorten audio cutter", "audio", "audio", "media", false, false, "video-to-gif split-file"],
];

function makeTool(details: ToolDetails, status: ToolMeta["status"]): ToolMeta {
  const [id, name, description, category, keywords, input, output, engine,
    batch = false, popular = false, related = ""] = details;
  return {
    id, name, description, category, engine, batch, popular, status,
    route: `/${id}`, offline: id !== "send-files",
    keywords: keywords.split(" "), inputs: input.split(" "), outputs: output.split(" "),
    related: related ? related.split(" ") : [],
    icon: categories.find((entry) => entry.id === category)!.icon,
  };
}

export const tools = [
  ...[...planned, ...soon].map((details) => makeTool(details,
    ["compress-image", "photo-for-forms", "joint-photo", "signature-cleaner", "passport-photo-sheet", "print-photos", "id-card-print", "resize-image", "crop-image", "rotate-flip-image", "adjust-image", "watermark-image", "image-color-picker", "convert-image", "remove-exif", "checksum", "file-type-detector", "compare-files", "hex-viewer", "split-file", "join-files", "encrypt-file", "decrypt-file",
      "favicon-maker", "collage-maker", "hide-details", "split-image", "join-images", "round-image", "meme-maker", "social-size", "blur-background", "signature-maker", "photo-dpi", "increase-image-size", "word-counter", "case-converter", "json-formatter", "csv-to-json", "json-to-csv", "base64", "url-encode",
      "remove-duplicate-lines", "sort-text", "text-compare", "kruti-dev-to-unicode", "clean-text", "csv-viewer", "text-encoding", "percentage-calculator", "age-calculator", "age-limit", "random-picker", "timer", "exam-countdown", "unit-converter", "color-converter",
      "gst-calculator", "emi-calculator", "marks-percentage", "amount-in-words", "cash-counter", "resume-maker", "marriage-biodata", "typing-test", "labels", "visiting-cards", "rate-list", "photo-check",
      "password-generator", "uuid-generator", "qr-code-generator", "barcode-generator", "zip-files", "extract-zip", "rename-files", "duplicate-files", "images-to-pdf", "scan-to-pdf",
      "merge-pdf", "split-pdf", "rotate-pdf", "unlock-pdf", "protect-pdf", "repair-pdf", "pdf-remove-details", "compress-pdf", "pdf-to-images", "pdf-to-text", "ocr-pdf", "image-to-text", "organize-pdf", "flatten-pdf", "pdf-extract-images", "pdf-to-word", "pdf-to-excel", "pdf-to-powerpoint", "watermark-pdf", "page-numbers-pdf", "crop-pdf", "redact-pdf", "sign-pdf", "pages-per-sheet", "remove-background", "send-files", "video-to-gif", "trim-audio"].includes(details[0]) ? "available" : "soon")),
];

const byId = new Map(tools.map((tool) => [tool.id, tool]));

export function getTool(id: string) {
  return byId.get(id);
}

export function availableTools() {
  return tools.filter((tool) => tool.status === "available");
}

export function relatedTools(id: string, limit = 4) {
  return (getTool(id)?.related ?? [])
    .map(getTool)
    .filter((tool): tool is ToolMeta => tool?.status === "available")
    .slice(0, Math.max(0, limit));
}

export function searchTools(query: string): ToolMeta[] {
  return rankTools(availableTools(), query);
}

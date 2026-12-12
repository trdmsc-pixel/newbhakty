// Transliterate on-device: no extra model call, and English, codes and punctuation stay intact.
const consonants:Record<string,string>={"क":"k","ख":"kh","ग":"g","घ":"gh","ङ":"ng","च":"ch","छ":"chh","ज":"j","झ":"jh","ञ":"ny","ट":"t","ठ":"th","ड":"d","ढ":"dh","ण":"n","त":"t","थ":"th","द":"d","ध":"dh","न":"n","प":"p","फ":"ph","ब":"b","भ":"bh","म":"m","य":"y","र":"r","ल":"l","व":"v","श":"sh","ष":"sh","स":"s","ह":"h","ळ":"l"};
const vowels:Record<string,string>={"अ":"a","आ":"aa","इ":"i","ई":"ee","उ":"u","ऊ":"oo","ऋ":"ri","ए":"e","ऐ":"ai","ओ":"o","औ":"au","ऑ":"o","ऍ":"e","ा":"aa","ि":"i","ी":"ee","ु":"u","ू":"oo","ृ":"ri","े":"e","ै":"ai","ो":"o","ौ":"au","ॉ":"o","ॅ":"e"};
const nukta:Record<string,string>={"क":"q","ख":"kh","ग":"gh","ज":"z","ड":"r","ढ":"rh","फ":"f","य":"y"};
const words:Record<string,string>={"मैं":"main","में":"mein","हूँ":"hoon","हूं":"hoon","हैं":"hain","है":"hai","क्यों":"kyun","नहीं":"nahi","क्या":"kya","किया":"kiya","लिए":"liye","की":"ki","भी":"bhi","ही":"hi","यह":"yeh","वह":"woh","मुझे":"mujhe","मेरा":"mera","मेरी":"meri","तेरी":"teri","दीजिए":"dijiye","करें":"karein","बनाएं":"banayein","भेजें":"bhejein","कहाँ":"kahan","वहाँ":"wahan","आज":"aaj","प्रोजेक्ट":"project","प्रोजेक्ट्स":"projects","टास्क":"task","टास्क्स":"tasks","इनवॉइस":"invoice","इंवॉइस":"invoice","इनवॉइसेस":"invoices","फीडबैक":"feedback","रिव्यू":"review","ईमेल":"email","मेल":"mail","क्लाइंट":"client","स्टेटस":"status","अपडेट":"update","प्रोग्रेस":"progress","पेंडिंग":"pending","कम्प्लीट":"complete","कंप्लीट":"complete","डन":"done","मार्क":"mark","नया":"naya","बनाओ":"banao","बना":"bana","करो":"karo","कर":"kar","बदल":"badal","बदलो":"badlo","भेज":"bhej","भेजो":"bhejo"};
export function romanHindi(text:string):string{
 return text.replace(/[\u0900-\u097f][\u0900-\u097f\u200c\u200d]*/gu,run=>{
  const clean=run.normalize("NFC").replace(/[\u200c\u200d]/gu,"");
  return clean.replace(/[\u0900-\u0963\u0970-\u097f]+|[\u0964-\u096f]/gu,word=>{
   if(words[word])return words[word];
   let out="";
   for(let i=0;i<word.length;i++){
    const c=word[i];
    if(consonants[c]){
     const marked=word[i+1]==="़";
     out+=marked?(nukta[c]||consonants[c]):consonants[c];
     if(marked)i++;
     const next=word[i+1];
     if(next==="्")i++;
     else if(!vowels[next]&&word.length>i+1)out+="a";
    }else if(vowels[c])out+=vowels[c];
    else if(c==="ं"||c==="ँ"||c==="ऀ")out+=/[कखगघ]/u.test(word[i+1]||"")?"ng":/[पफबभम]/u.test(word[i+1]||"")?"m":"n";
    else if(c==="ः")out+="h";
    else if(c==="।"||c==="॥")out+=".";
    else if(c>="०"&&c<="९")out+=String(c.charCodeAt(0)-0x0966);
   }
   return out;
  });
 });
}

// Deterministic pseudonym generator. Used as a privacy-preserving fallback
// when a Google Chat user resource id (e.g. `users/114571566...`) appears in a
// message body but cannot be resolved through members.json — surfacing a raw
// numeric id is both ugly and leaks an identifier we'd rather not expose in
// shared exports. The same input always produces the same pseudonym, so a
// participant reads consistently across all their messages.

const ADJECTIVES = [
  '고독한', '익명의', '쾌활한', '수줍은', '신비로운', '분주한', '게으른',
  '명랑한', '진지한', '호기심 많은', '우아한', '활기찬', '차분한', '도도한',
  '무뚝뚝한', '느긋한', '단호한', '낭만적인', '엉뚱한', '소심한',
  '대담한', '지혜로운', '의젓한', '재빠른', '꼼꼼한', '대범한',
];

const PERSONAS = [
  '미식가', '카피바라', '수달', '알파카', '라쿤', '사막여우', '부엉이',
  '펭귄', '너구리', '고슴도치', '청설모', '친칠라', '비버', '다람쥐',
  '코알라', '햄스터', '미어캣', '여행자', '몽상가', '관찰자',
  '서퍼', '바리스타', '플로리스트', '도서관 사서', '편집자',
];

const PLACES = [
  '수유산', '선릉역', '합정동', '망원동', '연남동', '성수동', '한남동',
  '이태원', '해방촌', '광화문', '양재천', '청량리', '도봉산', '잠실',
  '송파', '강남역', '사당역', '홍대입구', '종로3가', '신촌',
  '북촌', '서촌', '경복궁역', '석촌호수', '뚝섬',
];

const NAMES = [
  '맥그리거', '이혜미', '김상훈', '박지윤', '최재훈', '정수민', '한가람',
  '윤정원', '최슬기', '강민준', '송예린', '임도윤', '차세영', '모건',
  '호프만', '미카엘', '권다현', '나하영', '도지훈', '문선아',
  '오리진', '백승하', '서지안', '엄현수', '진영록',
];

function fnv1a(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

export function pseudonymFor(seed: string): string {
  const h = fnv1a(seed);
  const variant = h & 1;
  if (variant === 0) {
    const place = PLACES[(h >>> 1) % PLACES.length]!;
    const name = NAMES[(h >>> 9) % NAMES.length]!;
    return `${place} ${name}`;
  }
  const adj = ADJECTIVES[(h >>> 1) % ADJECTIVES.length]!;
  const persona = PERSONAS[(h >>> 9) % PERSONAS.length]!;
  return `${adj} ${persona}`;
}

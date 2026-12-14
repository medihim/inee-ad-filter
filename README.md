# 아이니의원 의료광고 소재 심의 필터

DRAFT 소재(이미지·영상)와 랜딩(디자인 이미지 또는 URL)을 넣으면 대한의사협회 의료광고심의위원회 기준으로
반려 / 보완요청 / 유보 / 통과를 예측하는 내부 도구입니다. 공식 심의를 대신하지 않습니다.

## 구조
- `public/index.html` 화면 + 금지어 규칙 검사(`/*RULES-START*/` 블록)
- `api/review.js` 서버: 접속 코드 확인 → 랜딩 URL 열기 → Claude(claude-opus-5-5)로 이미지 판독·판정
- `lib/landing.js` 랜딩 페이지 본문·이미지 추출 (내부망 주소 차단)
- `lib/guide.js` AI에 주는 심의 기준 요약
- `api/health.js` 환경변수 설정 여부 확인

## Vercel 환경변수 (필수)
| 이름 | 내용 |
|---|---|
| `ANTHROPIC_API_KEY` | Anthropic Console에서 발급한 API 키 |
| `ACCESS_CODE` | 화면 상단 "접속 코드" 칸에 넣을 비밀번호 |

환경변수를 바꾼 뒤에는 Redeploy 해야 반영됩니다.

## 비용 참고
검토 1건(이미지 6~10장)마다 Anthropic API 사용료가 듭니다. 정확한 금액은 Console의 Usage에서 확인하세요.

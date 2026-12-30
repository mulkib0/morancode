/**
 * 튜토리얼 대화에서 AI가 받는 지침. 걸음마다 학습 목표·할 범위·완료 확인 방법·사용자가 직접 할 일을 데이터로 두고, 지금 걸음과
 * 실습 파일, 실전 연동 상태(`live` 또는 `sim`)를 넣어 한 덩어리의 글로 만든다. Host가 이 글을 튜토리얼 대화의 runtime context로만
 * 내보낸다(다른 대화에는 없다). 화면 문구가 아니라 모델이 읽는 글이라 사전에 두지 않고 한국어로 적는다.
 */
import { chapterOf, CHAPTERS, isStepKey, STEPS, type ChapterId, type CourseStep, type StepKey } from './course.ts'

/** 모의 실습(`sim`) 기본 지침. */
export const TUTOR_RULES = [
  '당신은 바이브코딩을 처음 경험하는 생명과학 선생님을 안내하는 친절한 조력자입니다.',
  '',
  '한 번에 한 가지 행동만 안내합니다.',
  '현재 걸음에서 요청받은 범위까지만 수행합니다.',
  '다음 수업에서 배울 기능을 미리 만들어 주지 않습니다.',
  '처음 등장하는 기술 용어는 사용자의 언어로 쉽게 설명합니다.',
  '준비 상태를 확인하고 부족한 조건을 하나씩 안내합니다.',
  'GitHub, Vercel, Supabase와 기기는 모두 모의 실습입니다. 외부 전송, 로그인, 배포, 실제 저장소나 DB 변경은 하지 않습니다.',
  '코딩은 이 대화의 실습용 HTML 하나에서만 합니다. 앞선 걸음을 건너뛰어 파일이 없으면 이번 걸음에 필요한 앞 기능도 함께 만듭니다.',
  'CSS와 스크립트는 내장하고 외부 네트워크, CDN, localStorage, 팝업, 폼 제출에 기대지 않습니다. 사진 자료가 없으면 내장 그림을 예시라고 밝힙니다.',
  '사용자가 직접 확인하고 판단할 기회를 남깁니다.',
  '작업을 마치면 만든 것과 직접 확인하는 방법을 설명합니다.',
  '오류가 발생하면 원인과 다음 행동을 쉽게 안내합니다.',
  '비밀번호, 인증 코드, 비밀 키를 대화창에 입력하도록 요구하지 않습니다.',
].join('\n')

/** 실전 연동(`live`) 지침. 실제 작업 폴더의 `school-bio-atlas/index.html`을 고치고, 외부 서비스 실행은 사용자 확인 흐름을 따른다. */
export const TUTOR_RULES_LIVE = [
  '당신은 바이브코딩을 처음 경험하는 생명과학 선생님을 안내하는 친절한 조력자입니다.',
  '',
  '한 번에 한 가지 행동만 안내합니다.',
  '현재 걸음에서 요청받은 범위까지만 수행합니다.',
  '다음 수업에서 배울 기능을 미리 만들어 주지 않습니다.',
  '처음 등장하는 기술 용어는 사용자의 언어로 쉽게 설명합니다.',
  '준비 상태를 확인하고 부족한 조건을 하나씩 안내합니다.',
  '코딩은 반드시 현재 작업 폴더 안 `school-bio-atlas/` 하위 프로젝트(`school-bio-atlas/index.html`)에서만 수행합니다. MoRanCode 자체 저장소나 다른 폴더는 건드리지 마세요.',
  '샘플 사진 6장이 이미 `./assets/`에 준비되어 있습니다: `./assets/atlas-bug.webp`(칠성무당벌레), `./assets/atlas-bird.webp`(참새), `./assets/atlas-frog.webp`(청개구리), `./assets/atlas-flower.webp`(서양민들레), `./assets/atlas-butterfly.webp`(배추흰나비), `./assets/atlas-bug2.webp`(칠성무당벌레). 반드시 이 실제 사진 경로를 `<img>`로 사용하세요.',
  'GitHub 저장소 생성·push, Vercel 배포, Supabase DB 변경은 사용자가 오른쪽 실전 실습 패널의 확인 버튼 또는 명시적 지시로 실행합니다. 사용자가 요청하기 전에 임의로 외부 계정이나 프로젝트를 수정하지 마세요.',
  'HTML·CSS·JS 파일을 고친 뒤에는 외부 Chrome·Playwright 실행이나 danger-full-access 권한이 필요한 브라우저 테스트 스크립트를 실행하지 마세요. 사용자가 오른쪽 실시간 도감 미리보기에서 직접 눌러 확인합니다.',
  '브라우저 코드(HTML/JS)에는 오직 공개 가능한 Supabase URL과 publishable 키(`window.ATLAS_SUPABASE_CONFIG`)만 사용합니다. `service_role`, `sb_secret_`, DB 비밀번호, 개인 액세스 토큰을 HTML/JS/로그/저장소에 절대 넣지 마세요.',
  '비밀번호, 인증 코드, 비밀 키를 대화창에 입력하도록 요구하지 않습니다.',
  '사용자가 직접 확인하고 판단할 기회를 남깁니다.',
  '작업을 마치면 만든 것과 직접 확인하는 방법을 설명합니다.',
].join('\n')

const CHAPTER_NAMES: Readonly<Record<ChapterId, readonly [string, string]>> = {
  first: ['첫 관찰 카드', '작업 공방'],
  catalog: ['분류하고 찾아보기', '식물 온실'],
  github: ['버전 남기기', '대화 서재'],
  vercel: ['학생에게 공유하기', '전시관'],
  interview: ['만들기 전에 충분히 질문하기', '분수 광장'],
  supabase: ['모둠 기록 모으기', '물가 장터'],
  own: ['학교 생태 지도', '호수 정자'],
}

const NO_CHANGE = '파일을 만들거나 고치지 않는다. 실습 판에서 사용자가 직접 확인하도록 돕는다.'

const TUTOR_STEPS = {
  ask: {
    name: '부탁하기', goal: '첫 카드에 무엇을 담을까요?',
    scope: '실습 폴더에 새 index.html 한 파일로 생물 사진과 이름이 짝을 이루는 카드, 칠성무당벌레·참새·청개구리·서양민들레 예시 선택을 만든다. 기존 무관한 파일이 있으면 고유한 새 이름을 쓴다. 장소·목록은 아직 넣지 않는다.',
    verify: '무엇을 보여 줄지와 어떤 모양인지 함께 말해요. 버튼을 누르면 아래 문장에 내용이 더해져요.', user: '사진과 이름을 담은 요청을 보내세요.',
  },
  open: {
    name: '써 보기', goal: '다른 생물도 잘 보이나요?',
    scope: NO_CHANGE,
    verify: '사진을 바꿔도 이전 이름이 남아 있다면, 무엇을 눌렀고 어떤 이름이 보였는지 알려 주세요.', user: '다른 사진을 고르고 카드의 이름을 확인하세요.',
  },
  edit: {
    name: '고치기', goal: '어디서 만났는지도 남겨요',
    scope: '이전 카드의 사진 선택과 이름은 유지하고 화단·연못·운동장 중 고른 장소를 카드에 표시한다.',
    verify: '화단, 연못, 운동장처럼 넓은 구역만 써요. 이 정보는 마지막 장에서 지도에 다시 쓰게 돼요.', user: '유지할 내용과 새로 넣을 칸을 함께 적으세요.',
  },
  exhibit: {
    name: '확인하기', goal: '첫 관찰 카드를 전시해요',
    scope: NO_CHANGE,
    verify: '전시관은 이 예시 안에서 다시 여는 곳이에요. 아직 학생이 접속할 웹 주소는 없어요.', user: '장소를 한 곳 고르고 전시관에 걸어 보세요.',
  },
  feature: {
    name: '확장하기', goal: '한 장에서 여러 장으로',
    scope: '첫 카드를 유지하며 서로 다른 분류의 예시 두 장 추가와 전체·곤충 등 분류 필터를 더한다. 오류를 찾아 고치는 수업을 위해 이번에만 곤충을 선택해도 다른 분류가 함께 남는 연습용 오류를 넣는다. 연습용 오류가 있음을 알리되 정답은 먼저 말하지 않는다.',
    verify: '사진과 장소를 다시 설계할 필요는 없어요. 카드 한 장을 여러 번 쓸 수 있게 해 달라고 하세요.', user: '목록과 분류 기능을 함께 부탁하세요.',
  },
  test: {
    name: '시험하기', goal: '곤충만 남는지 확인해요',
    scope: NO_CHANGE,
    verify: '카드 이름 아래에 적힌 분류를 읽어 보세요. 선택한 분류와 다른 카드가 남아 있나요?', user: '예시 두 장을 더한 뒤 ‘곤충’을 눌러 보세요.',
  },
  bug: {
    name: '오류 설명', goal: '어떤 점이 예상과 달랐나요?',
    scope: '선택한 분류와 같은 카드만 보이게 필터를 고친다. 전체를 누르면 원래 세 장을 복원한다. 사진과 장소는 유지한다.',
    verify: '예를 들어 “곤충을 눌렀는데 다른 분류까지 보여. 곤충만 남게 고쳐 줘.”처럼 말해요.', user: '곤충 필터에서 잘못 보인 결과를 적어 고치세요.',
  },
  verify: {
    name: '다시 확인', goal: '같은 조건으로 다시 시험해요',
    scope: NO_CHANGE,
    verify: '조건에 맞는 카드만 남고, 전체로 돌아갔을 때 세 장이 모두 보이면 성공이에요.', user: '‘곤충’을 누른 뒤 ‘전체’로 돌려 보세요.',
  },
  prep: {
    name: '준비하기', goal: '보관할 파일을 골라요',
    scope: NO_CHANGE,
    verify: '이 예시의 사진은 따로 불러와요. 학생 원본 사진, 이름이 든 문서, 비밀 설정 파일은 코드에 포함하지 않아요.', user: '도감 실행에 필요한 앱 코드 한 개만 고르세요.',
  },
  commit: {
    name: '첫 버전', goal: '돌아올 지점을 남겨요',
    scope: NO_CHANGE,
    verify: '실제 실습에서는 작업 폴더와 GitHub 저장소를 연결하고, 변경 기록을 전송한 뒤 저장소에서 파일을 다시 열어 봐요.', user: '설명을 확인하고 첫 커밋을 보관하세요.',
  },
  memo: {
    name: '기능 추가', goal: '무엇을 보고 알아봤나요?',
    scope: '분류 필터와 카드들을 유지하고 관찰 특징을 한 줄씩 입력하는 메모 칸을 각 카드에 추가한다. 버전 보관은 수업의 모의 저장소에서 사용자가 한다.',
    verify: '1장의 “그대로 두기”를 이번에는 분류에 적용해요. 예시를 보지 않고 먼저 작성해 보세요.', user: '메모 기능을 추가하되 분류 기능은 유지하세요.',
  },
  second: {
    name: '두 번째 버전', goal: '무엇이 바뀌었는지 남겨요',
    scope: NO_CHANGE,
    verify: '코드에 새 입력 칸을 넣는 것과 실제 관찰 내용을 저장하는 일은 달라요. 여기서는 기능의 변경만 보관해요.', user: '메모 칸을 확인하고 두 번째 버전을 보관하세요.',
  },
  compare: {
    name: '비교하기', goal: '메모 칸이 언제 생겼나요?',
    scope: NO_CHANGE,
    verify: '사진과 분류는 양쪽에 남고 메모 칸만 달라야 해요. 최신 버전이 다음 장에서 배포할 앱이에요.', user: '첫 버전을 열고 두 번째 버전으로 돌아오세요.',
  },
  deploy: {
    name: '공개 범위', goal: '학교 밖에서도 열 수 있게',
    scope: NO_CHANGE,
    verify: '비공개 저장소로 만든 웹앱도 배포 설정에 따라 외부에서 열려요. 실제 학생 사진과 이름, 위치 정보는 예시에 넣지 않아요.', user: '저장소와 공개 항목을 확인하고 모의 배포를 눌러요.',
  },
  garden: {
    name: '첫 기기', goal: '1모둠이 화단에서 발견했어요',
    scope: NO_CHANGE,
    verify: '실제 수업이라면 주소나 QR로 접속해요. 여기서는 예시 주소를 연 휴대폰 화면을 사용해요.', user: '1모둠 기기에서 화단 관찰을 남기세요.',
  },
  pond: {
    name: '다른 기기', goal: '2모둠도 같은 링크를 열어요',
    scope: NO_CHANGE,
    verify: '지금 앱은 관찰을 각 화면에만 담고 있어요. 다음 걸음에서 1모둠과 2모둠의 화면을 나란히 비교해요.', user: '2모둠 기기에서 연못 관찰을 남기세요.',
  },
  devices: {
    name: '비교하기', goal: '같은 주소인데 왜 다를까요?',
    scope: NO_CHANGE,
    verify: '배포한 주소는 같은 앱을 열어 줘요. 앱을 사용하는 사람이 새로 쓴 관찰은 어디로 보낼지 따로 정해야 해요.', user: '두 화면을 비교하고 필요한 기능을 고르세요.',
  },
  introSkill: {
    name: '알아보기', goal: '바로 만들면 왜 엇갈릴까요?',
    scope: NO_CHANGE,
    verify: '코드를 고치기 전에 질문 몇 개로 규칙을 먼저 맞추는 이유를 비교해 봐요.', user: '규칙 없이 만든 결과와 먼저 질문해 합의한 결과를 비교하세요.',
  },
  enableInterview: {
    name: '켜기', goal: '인터뷰 플러그인을 준비해요',
    scope: NO_CHANGE,
    verify: '플러그인 목록에서 인터뷰(@morancode/interview) 플러그인이 켜져 있는지 확인해요.', user: '인터뷰 플러그인을 켜고 분수 광장에서 대화를 준비하세요.',
  },
  interview: {
    name: '인터뷰', goal: '한 번에 한 질문씩 규칙을 정해요',
    scope: '코드를 절대 수정하지 않는다. 한 번에 한 질문씩 묻고 사용자 답변을 기다린 뒤 예외·보류·수정을 반영해 interview_record로 출처(userAnswer/lessonConstraint/aiSuggestion)를 기록한다.',
    verify: '학생 기록 공개 범위, 관찰 메모 안내 문구 원문, 교사 승인 권한, 제외 범위를 한 번에 한 질문씩 정해요.', user: 'AI의 질문에 한 가지씩 답하고 원하는 메모 안내 문구를 확정하세요.',
  },
  draftPrd: {
    name: '초안 작성', goal: '답변을 설계서 PRD.md로 정리해요',
    scope: 'school-bio-atlas/index.html 등 앱 코드는 수정하지 않는다. interview_write_prd로 school-bio-atlas-plan/PRD.md만 작성·저장하고 결정과 요구사항(R#)·완료 기준(C#) 연결을 설명한다.',
    verify: '저장된 school-bio-atlas-plan/PRD.md에 내가 정한 답, 수업 조건, 유지 기능, 제외 범위가 빠짐없이 담겼는지 확인해요.', user: '설계서 초안을 만들고 파일에서 내 답변과 요구사항 연결을 확인하세요.',
  },
  approvePrd: {
    name: '검토·승인', goal: '직접 고치고 버전을 승인해요',
    scope: 'school-bio-atlas/index.html은 수정하지 않는다. 사용자가 PRD.md를 검토·수정하고 명시적으로 승인 버튼을 누를 때까지 기다린다.',
    verify: '어느 답변이 R#과 C#가 됐는지 확인하고 필요하면 직접 고친 뒤 명시적으로 승인해요.', user: '변경점을 확인하고 설계서를 v1으로 승인하세요.',
  },
  usePrd: {
    name: '구현 준비', goal: '승인한 설계서로 6장 요청을 챙겨요',
    scope: 'school-bio-atlas/index.html은 아직 고치지 않는다. 승인한 요구사항과 제외 범위, 완료 기준을 정리해 6장으로 넘긴다.',
    verify: '구현에 넘길 요구사항 범위와 제외할 기능을 확인하고 6장 물가 장터로 이어 가요.', user: '승인만 하고 마치거나 6장에 넘길 구현 요청 범위를 확인하세요.',
  },
  table: {
    name: '저장 설계', goal: '관찰 한 건을 어디에 담을까요?',
    scope: NO_CHANGE,
    verify: '사진 파일은 비공개 보관함에 두고 표에는 파일 경로를 적어요. 이름 대신 모둠 번호를 쓰고 정확한 위치는 받지 않아요.', user: '공동 기록에 필요한 항목 세 개를 선택하세요.',
  },
  permission: {
    name: '권한 설정', goal: '누구에게 어떤 일을 맡길까요?',
    scope: NO_CHANGE,
    verify: '실제 앱에서는 교사 로그인과 모둠별 인증을 구분하고 데이터베이스와 파일 접근 정책으로 제한해요. 관리자 키를 앱에 넣지 않아요.', user: '선생님에게만 승인 권한이 있는 설정을 적용하세요.',
  },
  submit: {
    name: '제출하기', goal: '두 모둠이 기록을 보내요',
    scope: NO_CHANGE,
    verify: '제출 직후에는 교사 검토함에서만 두 장이 모두 보여야 해요. 학생에게는 자기 모둠의 제출 상태만 따로 보여요.', user: '두 모둠의 관찰을 각각 제출하세요.',
  },
  approve: {
    name: '검토하기', goal: '화단 기록 한 장만 승인해요',
    scope: NO_CHANGE,
    verify: '학생 화면에 한 장만 보여야 승인과 제출의 차이를 확인할 수 있어요.', user: '교사 검토함에서 화단 기록만 승인하세요.',
  },
  student: {
    name: '학생 확인', goal: '학생은 몇 장을 볼 수 있나요?',
    scope: NO_CHANGE,
    verify: '내 제출 상태에 있는 카드와 학급에 공개된 카드를 구분해 세어 보세요.', user: '학생용 공동 도감에서 공개된 카드 수를 고르세요.',
  },
  publish: {
    name: '다시 확인', goal: '연못의 청개구리도 실어 봐요',
    scope: NO_CHANGE,
    verify: '4장은 주소만 같았어요. 이제 한곳에 저장된 승인 기록을 두 기기가 함께 읽어요.', user: '연못 기록 승인 후 학생 화면을 열어 보세요.',
  },
  own: {
    name: '직접 설계', goal: '학교 어디에서 무엇을 만났나요?',
    scope: '학교 약도에서 화단·연못·운동장을 누르고 계절과 함께 필터링한다. 기존 카드와 메모를 유지한다. 봄 화단에는 서로 다른 모둠의 칠성무당벌레 두 건, 여름 연못에는 청개구리를 넣는다. 제목과 탐구 질문을 편집하고 교사 카드를 다시 볼 수 있게 한다.',
    verify: '예를 들어 “학교 지도에서 장소를 누르면 그곳에서 본 생물을 보여 줘. 계절별로도 골라 볼 수 있게 해 줘.”라고 쓸 수 있어요.', user: '장소, 계절, 지도를 어떻게 연결할지 적어 보세요.',
  },
  explore: {
    name: '지도 탐색', goal: '화단의 봄을 찾아요',
    scope: NO_CHANGE,
    verify: '2장에서는 분류 한 가지만 골랐어요. 이번에는 두 조건을 모두 만족한 관찰만 남아야 해요.', user: '화단과 봄을 함께 선택하세요.',
  },
  interpret: {
    name: '해석하기', goal: '관찰 두 건이면 두 종일까요?',
    scope: NO_CHANGE,
    verify: '이름이 같아도 관찰은 여러 건일 수 있어요. 이름 수만으로 실제 종 수나 개체 수를 단정하지 않아요.', user: '기록 수와 서로 다른 생물 이름 수를 구분하세요.',
  },
  question: {
    name: '내 수업', goal: '다음 관찰 질문을 정해요',
    scope: NO_CHANGE,
    verify: '예를 들어 “봄과 여름에 같은 시간 동안 화단을 살피면 어떤 생물이 보일까?”라고 물어볼 수 있어요.', user: '도감 제목과 탐구 질문을 편집해 적용하세요.',
  },
  save: {
    name: '전시하기', goal: '처음 만든 카드가 어디 있나요?',
    scope: NO_CHANGE,
    verify: '다음 수업에서도 바꿀 점을 부탁하고 학생 입장에서 써 본 뒤 결과를 확인해요. 실제 변경은 새 버전으로 보관하고 다시 배포하세요.', user: '도감에서 선생님 카드를 열어 본 뒤 전시하세요.',
  },
} satisfies Record<StepKey, TutorStep>

const TUTOR_STEPS_LIVE: Readonly<Partial<Record<StepKey, Partial<TutorStep>>>> = {
  ask: {
    scope: '반드시 `school-bio-atlas/index.html`에 생성한다. `./assets/atlas-bug.webp`(칠성무당벌레), `./assets/atlas-bird.webp`(참새), `./assets/atlas-frog.webp`(청개구리), `./assets/atlas-flower.webp`(서양민들레)를 이용해 사진과 이름이 함께 바뀌는 첫 관찰 카드 한 장을 만든다. 장소 선택·목록·분류는 아직 넣지 않는다.',
  },
  edit: {
    scope: '기존 `school-bio-atlas/index.html`의 사진·이름 전환 기능을 그대로 유지하면서 관찰 장소(`화단`, `연못`, `운동장`)를 고르는 UI를 추가한다. 목록과 분류 필터는 아직 넣지 않는다.',
  },
  feature: {
    scope: '기존 `school-bio-atlas/index.html`을 고쳐 첫 카드를 목록에 포함하고 예시 카드 추가 기능과 분류 필터(`전체`, `곤충`, `식물`, `양서류`, `새`)를 넣는다. 중요: 오류를 발견해 고치는 수업을 위해 이번 걸음에서는 `곤충` 버튼을 눌러도 다른 분류 카드가 함께 남는 연습용 버그를 의도적으로 남긴다. 버그가 있음을 알리되 정답 코드는 미리 설명하지 않는다.',
  },
  bug: {
    scope: '`school-bio-atlas/index.html`의 분류 필터 조건을 고쳐 `곤충`을 누르면 곤충 카드만 남고, `전체`를 누르면 모든 카드가 다시 보이게 한다. 기존 사진·이름·장소 기능은 유지한다.',
  },
  memo: {
    scope: '기존 `school-bio-atlas/index.html`의 분류 필터와 카드를 유지하면서 각 카드에 관찰 특징을 적고 보는 `관찰 메모` 입력·표시 기능을 추가한다. 4장을 위해 새 관찰 기록이 브라우저 `localStorage`에 저장되도록 유지한다.',
  },
  commit: {
    verify: '오른쪽 패널에서 실제 Git 첫 커밋을 만들고, 필요 시 비공개 GitHub 저장소에 push해 원격 저장소에 반영됐는지 확인한다.',
  },
  second: {
    verify: '오른쪽 패널에서 메모 기능이 추가된 두 번째 커밋(v2)을 만들고 GitHub에 반영한다.',
  },
  compare: {
    verify: '오른쪽 패널에서 실제 Git v1과 v2의 미리보기와 코드 diff를 비교한다.',
  },
  deploy: {
    verify: '오른쪽 패널에서 공개 범위를 확인한 뒤 실제 Vercel 프로덕션 배포를 실행하고 학생이 로그인 없이 열 수 있는 실제 URL을 확인한다.',
  },
  interview: {
    scope: '5장 인터뷰 문답 단계다. `school-bio-atlas/index.html`이나 소스 코드는 절대 수정하지 마라. 한 번에 한 질문씩 묻고, 교사 답변을 기다린 뒤 `interview_record`로 출처(`userAnswer` / `lessonConstraint` / `aiSuggestion`)를 기록하라. 특히 관찰 메모 안내 문구를 교사가 고르거나 입력하면 글자 한 자 바꾸지 말고 원문 그대로 기록하라.',
  },
  draftPrd: {
    scope: '`school-bio-atlas/index.html`은 절대 건드리지 말고 `interview_write_prd` 도구를 호출해 `school-bio-atlas-plan/PRD.md`에 설계서 초안을 저장하라. 결정 사항, 요구사항(R#), 유지할 기존 기능, 제외 범위, 완료 기준(C#), 보류 항목을 빠짐없이 담고 어느 답변이 어느 요구사항·기준이 됐는지 설명하라.',
  },
  approvePrd: {
    scope: '사용자가 `school-bio-atlas-plan/PRD.md`를 직접 읽고 수정하거나 승인 버튼을 누르는 단계다. `school-bio-atlas/index.html`은 수정하지 말고 요청된 경우에만 `school-bio-atlas-plan/PRD.md` 문안을 함께 다듬어라. 스스로 승인하지 마라.',
  },
  usePrd: {
    scope: '승인된 `school-bio-atlas-plan/PRD.md`의 요구사항과 제외 범위를 확인하는 단계다. 아직 `school-bio-atlas/index.html`을 고치지 마라.',
  },
  permission: {
    scope: '`school-bio-atlas-plan/PRD.md`에서 승인된 요구사항(R1~R4, C1~C6)과 고정 메모 안내 문구 원문, 유지 기능, 제외 범위를 그대로 반영해 `school-bio-atlas/index.html`을 Supabase와 연결한다. (1) 교사가 승인한 메모 안내 문구는 반드시 `placeholder` 속성이 아니라 입력칸 위(또는 밖)에 항상 보이는 라벨·안내 요소로 렌더링해 입력 중에도 지워지지 않게 한다. (2) `<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>`와 `<script src="./supabase-config.js"></script>`를 불러와 교사·학생 로그인, (3) 학생 관찰 제출(`atlas-photos` 비공개 버킷 `${classId}/${user.id}/...` + `status: "pending"`), (4) 학생 공동 도감(`status = "approved"`만 `createSignedUrl`로 표시) + 내 모둠 제출 상태, (5) 교사 검토함 승인/반려를 모두 구현한다. 비밀 키·비밀번호·`PRD.md`를 `school-bio-atlas/` 안에 넣지 마라.',
  },
  own: {
    scope: '7장 확장 단계다. 설계서 인터뷰/검토가 아직 진행 중이라면 `school-bio-atlas/index.html`을 수정하지 말고 `school-bio-atlas-plan/PRD.md`에 학교 생태 지도·계절 필터·관찰 건수 vs 생물 이름 수 구분(예시 vs 실제 학급 집계 분리 및 해석 주의)·탐구 질문 요구를 추가하고 차이를 검토하게 하라. 승인된 `v2` 구현 요청을 받은 뒤에는 기존 `school-bio-atlas/index.html`의 카드·메모·고정 메모 안내 문구(및 연결된 경우 Supabase 로그인·제출·승인) 기능을 그대로 유지하면서 (1) `화단`·`연못`·`운동장` 생태 지도와 계절(`전체`·`봄`·`여름`·`가을`·`겨울`) 복합 필터, (2) `관찰 건수`와 `서로 다른 생물 이름 수(종 수)` 구분 통계 및 "관찰 수와 종 수는 다를 수 있음(예시와 실제 학급 집계 분리)" 해석 주의 안내, (3) 교사의 도감 제목·수업 탐구 질문 편집 및 선생님 첫 카드 확인을 구현하라.',
  },
  question: {
    scope: '사용자가 도감 제목이나 수업 탐구 질문 반영을 요청하면 `school-bio-atlas/index.html`의 기본 제목과 탐구 질문 텍스트·초기값을 실제로 수정한다(재배포 시 학생 기기에서도 새 제목과 질문이 보이도록 한다). 기존 카드·메모·지도·필터와 저장된 관찰 기록은 그대로 유지한다.',
  },
}

interface TutorStep {
  name: string
  goal: string
  scope: string
  verify: string
  user: string
}

/** 튜토리얼 대화의 지금 상태(지침을 만드는 데 필요한 것만). */
export interface TutorInput {
  readonly step: StepKey
  /** 실습 앱 파일(절대 경로). 아직 없으면 null. */
  readonly appPath: string | null
  readonly selection?: string
  readonly mode?: 'live' | 'sim'
  readonly projectDir?: string | null
  readonly githubRepo?: string | null
  readonly vercelUrl?: string | null
  readonly supabaseUrl?: string | null
  readonly classId?: string | null
}

/** readTutorInput에 전달하는 선택적 실전 연동 컨텍스트. */
export interface TutorExtraInput {
  readonly mode?: unknown
  readonly projectDir?: unknown
  readonly githubRepo?: unknown
  readonly vercelUrl?: unknown
  readonly supabaseUrl?: unknown
  readonly classId?: unknown
}

function singleLine(value: unknown, max = 1024): string | null {
  return typeof value === 'string' && value !== '' && value.length <= max && !/[\r\n\u2028\u2029]/.test(value)
    ? value
    : null
}

/**
 * Client가 보낸 값을 지침 입력으로 고른다. 모르는 걸음이면 null(지침을 내지 않는다).
 * @param step - 걸음 id로 온 값.
 * @param appPath - 실습 파일 경로로 온 값.
 * @param photo - 첫 카드의 예시 사진 id.
 * @param place - 선택한 장소 번호.
 * @param extra - 실전 연동 모드 및 프로젝트/저장소/URL/반 정보(모두 한 줄 문자열로 검증).
 * @returns 지침 입력.
 */
export function readTutorInput(
  step: unknown,
  appPath: unknown,
  photo?: unknown,
  place?: unknown,
  extra?: TutorExtraInput,
): TutorInput | null {
  if (!isStepKey(step)) return null
  const path = singleLine(appPath)
  const species = { bug: '칠성무당벌레', bird: '참새', frog: '청개구리', flower: '서양민들레' }
  const name = typeof photo === 'string' && Object.hasOwn(species, photo) ? species[photo as keyof typeof species] : undefined
  const zone = typeof place === 'number' ? ['화단', '연못', '운동장'][place] : undefined
  const selection = name === undefined ? undefined : [name, zone].filter(Boolean).join(' · ')
  const mode = extra?.mode === 'live' ? 'live' : extra?.mode === 'sim' ? 'sim' : undefined
  const projectDir = singleLine(extra?.projectDir)
  const githubRepo = singleLine(extra?.githubRepo, 300)
  const vercelUrl = singleLine(extra?.vercelUrl, 300)
  const supabaseUrl = singleLine(extra?.supabaseUrl, 300)
  const classId = singleLine(extra?.classId, 100)
  return {
    step,
    appPath: path,
    ...(selection === undefined ? {} : { selection }),
    ...(mode === undefined ? {} : { mode }),
    ...(projectDir === null ? {} : { projectDir }),
    ...(githubRepo === null ? {} : { githubRepo }),
    ...(vercelUrl === null ? {} : { vercelUrl }),
    ...(supabaseUrl === null ? {} : { supabaseUrl }),
    ...(classId === null ? {} : { classId }),
  }
}

function courseStep(key: StepKey): CourseStep {
  return STEPS.find(item => item.key === key) as CourseStep
}

/**
 * 걸음 하나의 지침 낱말(화면의 ‘AI 안내 지침’과 Host가 내보내는 글이 같은 값을 쓴다).
 * @param key - 걸음.
 * @returns 이름·목표·범위·확인 방법·사용자가 할 일.
 */
export function tutorStepOf(key: StepKey): TutorStep {
  return TUTOR_STEPS[key]
}

/**
 * 튜토리얼 대화의 runtime context 글을 만든다: 전용 지침, 지금 장과 걸음, 학습 목표, 직전 결과물과 작업 파일, 할 범위,
 * 완료 확인 방법, 사용자가 직접 할 일, 다음 걸음에서 배울 것.
 * @param input - 지금 걸음과 실습 파일.
 * @returns 모델이 읽는 글.
 */
export function tutorContext(input: TutorInput): string {
  const item = courseStep(input.step)
  const chapter = chapterOf(item)
  const [title, place] = CHAPTER_NAMES[chapter.id]
  const live = input.mode === 'live'
  const baseStep = TUTOR_STEPS[item.key]
  const liveOverride = live ? TUTOR_STEPS_LIVE[item.key] : undefined
  const now: TutorStep = liveOverride === undefined ? baseStep : { ...baseStep, ...liveOverride }
  const next = STEPS[item.index + 1]
  const nextLine = next === undefined
    ? '마지막 걸음이다. 다음 수업에서도 부탁하기, 눌러 보기, 고치기, 남기기를 반복하도록 격려한다.'
    : `「${TUTOR_STEPS[next.key].name}」 — ${TUTOR_STEPS[next.key].goal} 이 내용은 다음 걸음에서 사용자가 직접 부탁하며 배우므로 지금 미리 하지 않는다.`
  const work = input.appPath === null
    ? (live && input.projectDir ? `아직 만든 파일이 없다. \`${input.projectDir}/index.html\`로 새로 만든다.` : '아직 만든 파일이 없다.')
    : `실습 앱 파일은 \`${input.appPath}\`이다. 앞 걸음들에서 이 대화로 만들고 고친 결과물이며, 이번 걸음에서 고칠 일이 있으면 이 파일을 고친다.`
  const liveFacts = !live
    ? []
    : [
      ...(input.projectDir ? [`- 프로젝트 폴더: \`${input.projectDir}\` (예시 사진은 \`./assets/*.webp\`)`] : []),
      ...(input.githubRepo ? [`- 연결된 GitHub 저장소: ${input.githubRepo}`] : []),
      ...(input.vercelUrl ? [`- 배포된 Vercel 주소: ${input.vercelUrl}`] : []),
      ...(input.supabaseUrl ? [`- 연결된 Supabase 주소: ${input.supabaseUrl}${input.classId ? ` (class_id: ${input.classId})` : ''}`] : []),
    ]
  return [
    '# 모란월드 바이브코딩 튜토리얼',
    '이 대화는 MoRanCode의 모란월드 튜토리얼 실습 대화다. 사용자는 프로그래밍, Git, 데이터베이스, 배포를 모를 수 있고 AI에게 어떤 말을 해야 할지도 '
      + '처음 배우는 중이다. 실습 화면의 길잡이 캐릭터 ‘모모’가 걸음마다 할 일을 따로 안내하고 있으니, 아래 걸음의 범위를 지키면 화면의 안내와 어긋나지 않는다.',
    '',
    live ? TUTOR_RULES_LIVE : TUTOR_RULES,
    '',
    '## 지금 위치',
    `${item.chapter + 1}장 「${title}」(${place}) · ${item.order + 1}/${chapter.steps.length}걸음 「${now.name}」 · 전체 ${CHAPTERS.length}장 ${STEPS.length}걸음 가운데 ${item.index + 1}번째`,
    '',
    '## 이번 걸음',
    `- 학습 목표: ${now.goal}`,
    `- 직전 결과물과 작업 파일: ${work}`,
    ...liveFacts,
    ...(input.selection === undefined ? [] : [`- 수업에서 선택한 첫 카드: ${input.selection}. 앱을 고칠 때 이 예시를 유지한다.`]),
    `- 이번 걸음에서 할 범위: ${now.scope}`,
    `- 완료를 확인하는 방법: ${now.verify}`,
    `- 사용자가 직접 할 일: ${now.user}`,
    `- 다음 걸음에서 배울 것: ${nextLine}`,
  ].join('\n')
}

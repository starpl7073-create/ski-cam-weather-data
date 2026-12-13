const domesticCameras = {
  konjiam: {
    ko: '곤지암 리조트', en: 'Konjiam Resort', type: 'stream',
    official: 'https://m.konjiamresort.co.kr/ski/skiLveCam.dev',
    cameras: [
      ["1", "정상 휴게소", "Summit lodge"],
      ["2", "정상부 슬로프", "Upper slopes"],
      ["3", "중간 슬로프", "Mid-mountain"],
      ["4", "초중급 베이스", "Beginner / intermediate base"],
      ["5", "중상급 베이스", "Intermediate / advanced base"]
    ]
  },
  jisan: {
    ko: '지산 포레스트', en: 'Jisan Forest', type: 'stream',
    official: 'https://www.jisanresort.co.kr/w/ski/slopes/webcam.asp',
    cameras: [
      ["1", "레몬 탑승장", "Lemon lift"],
      ["2", "오렌지 / 뉴오렌지 탑승장", "Orange / New Orange lift"],
      ["3", "5번 / 6번 슬로프", "Slopes 5 / 6"],
      ["4", "블루 탑승장", "Blue lift"],
      ["5", "실버 탑승장", "Silver lift"]
    ]
  },
  elysian: {
    ko: '엘리시안 강촌', en: 'Elysian Gangchon', type: 'registry',
    registry: 'https://raw.githubusercontent.com/powder-nomad/open-ski-data/main/registry/kr/gangwon/elysian-gangchon/webcams.json',
    official: 'https://www.elysian.co.kr/about-gangchon/ski?backpath=homeg',
    cameras: [
      ["1", "챌린지하우스 광장", "Challenge House Plaza"],
      ["2", "페가수스 슬로프", "Pegasus"],
      ["3", "디어 슬로프", "Deer"],
      ["4", "래빗 슬로프", "Rabbit"],
      ["5", "드래곤 슬로프", "Dragon"],
      ["6", "알프하우스 광장", "Alp House"]
    ]
  },
  vivaldi: {
    ko: '비발디파크', en: 'Vivaldi Park', type: 'external',
    official: 'https://www.sonohotelsresorts.com/skiboard/status',
    hint: {ko: '소노 화면에서 ‘온라인캠’을 누른 뒤 보고 싶은 지점을 선택하세요.', en: 'On the Sono page, tap 온라인캠 (Webcam), then choose a slope.'},
    cameras: [
      ["1", "소노 온라인캠 열기 ↗", "Open Sono webcam ↗"]
    ]
  },
  phoenix: {
    ko: '휘닉스 평창', en: 'Phoenix Pyeongchang', type: 'stream',
    official: 'https://phoenixhnr.co.kr/page/pyeongchang/guide/operation/sketchMovie',
    cameras: [
      ["1", "호크 / 스패로우", "Hawk / Sparrow"],
      ["2", "도도", "Dodo"],
      ["3", "불새마루", "Bulsæmaru"],
      ["4", "베이스", "Base"],
      ["5", "루지랜드", "Luge Land"],
      ["6", "스노우 빌리지", "Snow Village"],
      ["7", "몽블랑 정상", "Mont Blanc summit"]
    ]
  },
  alpensia: {
    ko: '알펜시아', en: 'Alpensia', type: 'embed',
    official: 'https://www.alpensia.com/guide/web-cam.do',
    cameras: [
      ["1", "스키장 전경", "Ski Area", "https://www.youtube.com/embed/kE62d_yM-t8?autoplay=1&mute=1&playsinline=1"]
    ]
  },
  high1: {
    ko: '하이원', en: 'High1', type: 'external',
    official: 'https://www.high1.com/ski/slopeView.do?key=748&mode=p',
    hint: {ko: '지점을 누르면 하이원 공식 플레이어에서 영상이 열려요.', en: 'Choose a location to open its High1 webcam.'},
    cameras: [
      ["1", "제우스2번 슬로프 입구", "Zeus 2 entrance"],
      ["2", "헤라2번 슬로프 입구", "Hera 2 entrance"],
      ["3", "하이원 탑", "High1 Top"],
      ["4", "아테나1번 슬로프", "Athena 1"],
      ["5", "마운틴 허브 베이스", "Mountain Hub base"],
      ["6", "아테나2번 슬로프", "Athena 2"],
      ["7", "마운틴 베이스", "Mountain base"],
      ["8", "아테나2번 슬로프 하단", "Lower Athena 2"],
      ["9", "빅토리아 상단", "Upper Victoria"],
      ["10", "제우스 2번", "Zeus 2"],
      ["11", "밸리 허브 베이스", "Valley Hub base"],
      ["12", "빅토리아1번 슬로프", "Victoria 1"],
      ["13", "제우스3번 슬로프", "Zeus 3"],
      ["14", "제우스3번 중단부", "Mid Zeus 3"],
      ["15", "아폴로4번 중단부", "Mid Apollo 4"],
      ["16", "아폴로 베이스", "Apollo base"],
      ["17", "제우스3번 하단", "Lower Zeus 3"],
      ["18", "밸리 베이스", "Valley base"]
    ].map(([channel, ko, en]) => [channel, ko, en, 'http://www.high1.com/webcam/pop_webcam.do?ch='+channel])
  },
  welli: {
    ko: '웰리힐리파크', en: 'Welli Hilli Park', type: 'stream',
    official: 'https://www.wellihillipark.com/home/customer/webcam',
    cameras: [
      ["1", "D1", "D1"],
      ["2", "베이스 광장", "Base plaza"],
      ["3", "B2", "B2"],
      ["4", "정상 광장", "Summit plaza"],
      ["5", "D+", "D+"],
      ["6", "워터플래닛", "Water Planet"]
    ]
  },
  oak: {
    ko: '오크밸리', en: 'Oak Valley', type: 'external',
    official: 'https://oakvalley.co.kr/ski/introduction/realtime#ski-hall',
    cameras: [["official", "오크밸리 공식 웹캠 확인", "Check Oak Valley webcams"]]
  },
  o2: {
    ko: '오투리조트', en: 'O2 Resort', type: 'external',
    official: 'https://www.o2resort.com/GDE/webcam.jsp',
    hint: {ko: '지점을 선택하면 오투리조트 플레이어가 열려요.', en: 'Choose a location to open the O2 Resort player.'},
    cameras: [
      ["0", "글로리 2 · 스키광장", "Glory 2 · Ski Plaza"],
      ["1", "드림 1 · 오렌지", "Dream 1 · Orange"],
      ["2", "버금마루 · 해피", "Beogeum Maru · Happy"],
      ["3", "으뜸마루", "Eutteum Maru"],
      ["4", "글로리 1 · 타워콘도", "Glory 1 · Tower Condo"],
      ["5", "해피 · 패션 2", "Happy · Passion 2"],
      ["6", "드림 2", "Dream 2"],
      ["7", "글로리 3", "Glory 3"]
    ].map(([ch,ko,en]) => [ch,ko,en,'http://118.46.149.144:8080/streaming/streamhls.jsp?ch='+ch])
  },
  muju: {
    ko: '무주 덕유산', en: 'Muju Deogyusan', type: 'external',
    hint: {ko: '지점을 선택하면 무주 공식 웹캠이 열려요. 모차르트 · 미뉴에트는 12월 11일 확인 시 송출되지 않았어요.', en: 'Choose a location to open the Muju player. Mozart · Minuet was unavailable on Dec 11.'},
    official: 'https://www.mdysresort.com/guide/webcam.asp',
    cameras: [
      ["07", "설천봉 정상", "Seolcheon Peak"],
      ["06", "설천 상단 슬로프", "Upper Seolcheon slope"],
      ["09", "폴카", "Polka"],
      ["10", "실크로드 · 미뉴에트 하단", "Silk Road · Lower Minuet"],
      ["02", "만선봉 정상", "Manseon Peak"],
      ["03", "하이디하우스", "Heidi House"],
      ["04", "서역기행 · 썬다운", "Seoyeok Gihaeng · Sundown"],
      ["11", "커넥션", "Connection"],
      ["05", "설천하우스", "Seolcheon House"],
      ["01", "만선하우스", "Manseon House"]
    ].map(([ch,ko,en]) => [ch,ko,en,'http://www.mdysresort.com/guide/webcam_popup_jh.asp?cam_num='+ch])
  },
  eden: {
    ko: '에덴밸리', en: 'Eden Valley', type: 'external',
    official: 'https://www.edenvalley.co.kr/CS/cam_pop1.asp',
    statusOnly: true,
    hint: {ko: '12월 11일 확인 시 공식 카메라 두 곳 모두 송출이 일시 제한됐어요.', en: 'Both official cameras reported a temporary streaming restriction on Dec 11.'},
    cameras: [["official", "에덴밸리 공식 웹캠 확인", "Check Eden Valley webcams"]]
  }
};

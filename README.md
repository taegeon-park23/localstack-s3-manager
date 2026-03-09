# LocalStack S3 Manager

LocalStack 환경에서 구동되는 가상의 S3 스토리지를 직관적으로 관리할 수 있는 경량화된 웹 기반 파일 관리 시스템입니다. 복잡한 AWS CLI 명령어 없이, 브라우저 상에서 Google Drive나 AWS Console과 유사한 모던한 UI를 통해 버킷과 객체(파일/폴더)를 제어할 수 있습니다.

## 🌟 주요 기능

- **버킷(Bucket) 관리**:
- 새 버킷 생성 및 전체 버킷 목록 조회.
- 버킷 삭제 (내부 파일이 존재해도 강제 삭제 지원).

- **객체(Object) 및 폴더 관리**:
- 트리 탐색기(Tree Explorer)를 통한 계층적 구조 확인.
- 가상 폴더 생성 및 삭제 (비어있을 경우).
- 다중 파일 선택 및 일괄 삭제 기능.

- **파일 업로드 및 다운로드**:
- 드래그 앤 드롭(Drag & Drop)을 지원하는 파일 업로드.
- 개별 파일 다운로드 및 특정 폴더/버킷 전체 ZIP 압축 다운로드.
- 선택한 파일들을 압축하여 다른 버킷으로 복사 (폴더 구조 유지 옵션 제공).

- **파일 미리보기 및 메타데이터**:
- 텍스트 및 이미지 파일의 브라우저 내 미리보기 지원.
- 전체화면(Modal) 미리보기 기능.
- 객체 메타데이터 조회 및 클립보드 원클릭 복사.

## 🛠 기술 스택

- **Backend**: Node.js, Express
- **AWS SDK**: `@aws-sdk/client-s3`, `@aws-sdk/s3-request-presigner` (AWS SDK for JavaScript v3)
- **Frontend**: HTML5, Vanilla JavaScript, Tailwind CSS (CDN), Google Material Icons
- **기타 라이브러리**: `multer` (파일 업로드 처리), `archiver` (ZIP 압축 처리)

## 📋 사전 요구 사항 (Prerequisites)

이 애플리케이션을 실행하기 전에 다음 환경이 준비되어 있어야 합니다.

1. **Node.js**: 서버 실행 및 패키지 관리를 위해 필요합니다. (확실한 버전은 알 수 없으나, Express 5.x를 지원하는 최신 LTS 버전 권장)
2. **LocalStack**: 로컬 AWS 에뮬레이터가 실행 중이어야 합니다.

- 기본적으로 `http://localhost:4566` 엔드포인트를 바라보도록 설정되어 있습니다.

> **참고**: S3 클라이언트 접근 권한(Credentials)은 LocalStack용 더미 데이터(`accessKeyId: "test"`, `secretAccessKey: "test"`)로 하드코딩되어 있으므로 실제 AWS 자격 증명이 필요하지 않습니다.

## 🚀 설치 및 실행 방법

1. **패키지 설치**: 프로젝트 루트 디렉토리에서 다음 명령어를 실행하여 의존성 패키지를 설치합니다.

```bash
npm install

```

2. **서버 실행**: `server.js` 파일을 실행하여 백엔드 서버를 가동합니다.

```bash
node server.js

```

3. **접속**: 서버가 정상적으로 실행되면 브라우저를 열고 다음 주소로 접속합니다.

```
http://localhost:4000

```

## 📁 프로젝트 주요 구조

- `server.js`: Express 기반의 메인 서버 로직 및 API 라우터 (업로드/다운로드/S3 통신).
- `s3.js`: AWS SDK S3 클라이언트 설정 파일 (LocalStack 엔드포인트 연결).
- `public/index.html`: 프론트엔드 UI를 담당하는 단일 HTML 파일 (Tailwind CSS 및 Vanilla JS 로직 포함).
- `package.json`: 프로젝트 메타데이터 및 의존성 모듈 목록.

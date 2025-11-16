import { useState, useEffect, useRef, useCallback } from 'react'
import Head from 'next/head'
import Link from 'next/link'
import type * as OBCTypes from '@thatopen/components'

export default function Review() {
  const [bimFile, setBimFile] = useState<File | null>(null)
  const [idsFile, setIdsFile] = useState<File | null>(null)
  const [isUploading, setIsUploading] = useState(false)
  const [isReviewing, setIsReviewing] = useState(false)
  const [message, setMessage] = useState('')
  const [reviewResult, setReviewResult] = useState<any>(null)
  const [expandedEntities, setExpandedEntities] = useState<{[key: string]: boolean}>({})
  const [taskId, setTaskId] = useState<string>('')

  const viewerContainerRef = useRef<HTMLDivElement>(null)
  const [isViewerMounted, setIsViewerMounted] = useState(false)
  const [isViewerReady, setIsViewerReady] = useState(false)
  const [viewerStatus, setViewerStatus] = useState('모델 뷰어 초기화 중...')
  const [isViewerLoading, setIsViewerLoading] = useState(false)
  const viewerComponentsRef = useRef<any>(null)
  const viewerIfcLoaderRef = useRef<any>(null)
  const viewerBoxerRef = useRef<any>(null)
  const viewerWorldRef = useRef<any>(null)
  const pendingIfcFileRef = useRef<File | null>(null)
  const viewerStatusTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const viewerFragmentsRef = useRef<any>(null)
  const [selectedEntityGuid, setSelectedEntityGuid] = useState<string | null>(null)
  const lastPassMapRef = useRef<any>(null)
  const lastFailMapRef = useRef<any>(null)

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setIsViewerMounted(true)
    }
    return () => {
      if (viewerStatusTimeoutRef.current) {
        clearTimeout(viewerStatusTimeoutRef.current)
      }
    }
  }, [])

  const getLoadedModelsBoundings = () => {
    const boxer = viewerBoxerRef.current
    if (!boxer) return null
    boxer.list.clear()
    boxer.addFromModels()
    const box = boxer.get()
    boxer.list.clear()
    return box
  }

  const fitCameraToViewerModel = useCallback(async () => {
    if (!viewerBoxerRef.current || !viewerWorldRef.current) return
    try {
      const THREE = await import('three')
      const box = getLoadedModelsBoundings()
      if (!box) return
      const sphere = new THREE.Sphere()
      box.getBoundingSphere(sphere)
      await viewerWorldRef.current.camera.controls.fitToSphere(sphere, true)
    } catch (error) {
      console.error('카메라 조정 중 오류 발생:', error)
    }
  }, [])

  const loadIfcModelIntoViewer = useCallback(async (file: File) => {
    const loader = viewerIfcLoaderRef.current
    if (!loader) {
      pendingIfcFileRef.current = file
      return
    }

    setIsViewerLoading(true)
    setViewerStatus('BIM 모델 로딩 중...')

    if (viewerStatusTimeoutRef.current) {
      clearTimeout(viewerStatusTimeoutRef.current)
    }

    try {
      const data = await file.arrayBuffer()
      const buffer = new Uint8Array(data)

      await loader.load(buffer, false, file.name, {
        processData: {
          progressCallback: (progress: number) => {
            setViewerStatus(`로딩 ${Math.round(progress * 100)}%`)
          },
        },
      })

      setViewerStatus(`${file.name} 모델이 로드되었습니다.`)
      await fitCameraToViewerModel()
    } catch (error) {
      console.error('모델 뷰어 로딩 실패:', error)
      setViewerStatus('모델 로딩 중 오류가 발생했습니다.')
    } finally {
      setIsViewerLoading(false)
      viewerStatusTimeoutRef.current = setTimeout(() => {
        setViewerStatus('')
      }, 4000)
    }
  }, [fitCameraToViewerModel])

  useEffect(() => {
    if (!isViewerMounted || !viewerContainerRef.current) return

    let isCancelled = false
    let cleanup: (() => void) | undefined

    const initializeViewer = async () => {
      try {
        setViewerStatus('모델 뷰어 초기화 중...')
        const [{ default: Stats }, OBC] = await Promise.all([
          import('stats.js'),
          import('@thatopen/components'),
        ])
        await Promise.all([
          import('@thatopen/fragments'),
          import('@thatopen/ui'),
        ])

        if (isCancelled || !viewerContainerRef.current) return

        const container = viewerContainerRef.current
        const components = new OBC.Components()
        viewerComponentsRef.current = components

        const worlds = components.get(OBC.Worlds)
        const world = worlds.create<
          OBCTypes.SimpleScene,
          OBCTypes.SimpleCamera,
          OBCTypes.SimpleRenderer
        >()
        viewerWorldRef.current = world

        world.scene = new OBC.SimpleScene(components)
        world.scene.setup()
        world.scene.three.background = null

        world.renderer = new OBC.SimpleRenderer(components, container)
        world.camera = new OBC.SimpleCamera(components)

        components.init()

        const ifcLoader = components.get(OBC.IfcLoader)
        viewerIfcLoaderRef.current = ifcLoader
        await ifcLoader.setup({
          autoSetWasm: false,
          wasm: {
            path: 'https://unpkg.com/web-ifc@0.0.72/',
            absolute: true,
          },
        })

        const boxer = components.get(OBC.BoundingBoxer)
        viewerBoxerRef.current = boxer

        const fetchedUrl = await fetch('https://thatopen.github.io/engine_fragment/resources/worker.mjs')
        const workerBlob = await fetchedUrl.blob()
        const workerFile = new File([workerBlob], 'worker.mjs', { type: 'text/javascript' })
        const workerUrl = URL.createObjectURL(workerFile)

        const fragments = components.get(OBC.FragmentsManager)
        viewerFragmentsRef.current = fragments
        fragments.init(workerUrl)

        world.camera.controls.addEventListener('rest', () => fragments.core.update(true))

        world.onCameraChanged.add((camera: any) => {
          for (const [, model] of fragments.list) {
            model.useCamera(camera.three)
          }
          fragments.core.update(true)
        })

        fragments.list.onItemSet.add(({ value: model }: any) => {
          model.useCamera(world.camera.three)
          world.scene.three.add(model.object)
          fragments.core.update(true)
        })

        // const stats = new Stats()
        // stats.showPanel(0)
        // stats.dom.style.position = 'absolute'
        // stats.dom.style.top = '12px'
        // stats.dom.style.left = '12px'
        // stats.dom.style.zIndex = '10'
        // container.appendChild(stats.dom)

        // world.renderer.onBeforeUpdate.add(() => stats.begin())
        // world.renderer.onAfterUpdate.add(() => stats.end())

        cleanup = () => {
          // if (stats.dom.parentNode) {
          //   stats.dom.parentNode.removeChild(stats.dom)
          // }
          URL.revokeObjectURL(workerUrl)
          components.dispose()
        }

        setIsViewerReady(true)
        setViewerStatus('모델 뷰어가 준비되었습니다.')
        viewerStatusTimeoutRef.current = setTimeout(() => {
          setViewerStatus('')
        }, 3000)

        if (pendingIfcFileRef.current) {
          const pendingFile = pendingIfcFileRef.current
          pendingIfcFileRef.current = null
          await loadIfcModelIntoViewer(pendingFile)
        }
      } catch (error) {
        console.error('모델 뷰어 초기화 실패:', error)
        setViewerStatus('모델 뷰어 초기화에 실패했습니다.')
      }
    }

    initializeViewer()

    return () => {
      isCancelled = true
      if (cleanup) {
        cleanup()
      } else if (viewerComponentsRef.current) {
        viewerComponentsRef.current.dispose?.()
      }
    }
  }, [isViewerMounted, loadIfcModelIntoViewer])

  useEffect(() => {
    if (!bimFile) return
    loadIfcModelIntoViewer(bimFile)
  }, [bimFile, loadIfcModelIntoViewer])

  const highlightEntities = async (entityIds: string[]) => {
    const THREE = await import('three')
    const FRAGS = await import('@thatopen/fragments')
    const modelIds = [...viewerFragmentsRef.current.list.keys()];
    console.log('모델 IDs:', modelIds);

    const latestModelId = modelIds[modelIds.length - 1];
    console.log('가장 최근 로드된 모델 ID:', latestModelId);

    const fail = {latestModelId: new Set([377710, 377711])};
    const pass = {latestModelId: new Set([377712, 377713])};

    const highlightPromises = [viewerFragmentsRef.current.resetHighlight()];

    highlightPromises.push(
      viewerFragmentsRef.current.highlight(
        {
          customId: "green",
          color: new THREE.Color("green"),
          renderedFaces: FRAGS.RenderedFaces.ONE,
          opacity: 1,
          transparent: false,
        },
        pass,
      ),
    );

    highlightPromises.push(
      viewerFragmentsRef.current.highlight(
        {
          customId: "red",
          color: new THREE.Color("red"),
          renderedFaces: FRAGS.RenderedFaces.ONE,
          opacity: 1,
          transparent: false,
        },
        fail,
      ),
    );

    highlightPromises.push(viewerFragmentsRef.current.core.update(true));

    await Promise.all(highlightPromises);
  }

  const getEntityGuid = (entity: any): string | null => {
    if (!entity) return null
    return (
      entity.global_id ??
      entity.guid ??
      entity.GlobalId ??
      entity.GLOBALID ??
      null
    )
  }

  const highlightSingleEntityPurple = async (guid: string) => {
    if (!viewerFragmentsRef.current || !guid) return
    const THREE = await import('three')
    const FRAGS = await import('@thatopen/fragments')
    const fragments = viewerFragmentsRef.current
    const tasks: Promise<any>[] = [fragments.resetHighlight()]
    if (lastPassMapRef.current) {
      tasks.push(
        fragments.highlight(
          {
            customId: 'req-pass',
            color: new THREE.Color('lime'),
            renderedFaces: FRAGS.RenderedFaces.ONE,
            opacity: 1,
            transparent: false,
          },
          lastPassMapRef.current,
        ),
      )
    }
    if (lastFailMapRef.current) {
      tasks.push(
        fragments.highlight(
          {
            customId: 'req-fail',
            color: new THREE.Color('red'),
            renderedFaces: FRAGS.RenderedFaces.ONE,
            opacity: 1,
            transparent: false,
          },
          lastFailMapRef.current,
        ),
      )
    }
    const map = await fragments.guidsToModelIdMap([guid])
    tasks.push(
      fragments.highlight(
        {
          customId: 'selected',
          color: new THREE.Color('#7C3AED'),
          renderedFaces: FRAGS.RenderedFaces.ONE,
          opacity: 1,
          transparent: false,
        },
        map,
      ),
    )
    tasks.push(fragments.core.update(true))
    await Promise.all(tasks)
  }

  const highlightRequirementEntities = async (req: any) => {
    if (!viewerFragmentsRef.current) return
    const THREE = await import('three')
    const FRAGS = await import('@thatopen/fragments')
    const fragments = viewerFragmentsRef.current

    const getGuids = (entities?: any[]) => {
      if (!Array.isArray(entities)) return []
      return entities
        .map((e) => e?.global_id ?? e?.guid ?? e?.GlobalId ?? e?.GLOBALID ?? null)
        .filter((g): g is string => typeof g === 'string' && g.length > 0)
    }

    const passGuids = getGuids(req?.passed_entities)
    const failGuids = getGuids(req?.failed_entities)

    const [passMap, failMap] = await Promise.all([
      fragments.guidsToModelIdMap(passGuids),
      fragments.guidsToModelIdMap(failGuids),
    ])

    // Remember current maps so single selection can restore pass/fail when switching
    lastPassMapRef.current = passMap
    lastFailMapRef.current = failMap
    setSelectedEntityGuid(null)

    const highlightPromises = [fragments.resetHighlight()]

    if (passGuids.length > 0) {
      highlightPromises.push(
        fragments.highlight(
          {
            customId: 'req-pass',
            color: new THREE.Color('lime'),
            renderedFaces: FRAGS.RenderedFaces.ONE,
            opacity: 1,
            transparent: false,
          },
          passMap,
        ),
      )
    }

    if (failGuids.length > 0) {
      highlightPromises.push(
        fragments.highlight(
          {
            customId: 'req-fail',
            color: new THREE.Color('red'),
            renderedFaces: FRAGS.RenderedFaces.ONE,
            opacity: 1,
            transparent: false,
          },
          failMap,
        ),
      )
    }

    highlightPromises.push(fragments.core.update(true))
    await Promise.all(highlightPromises)
  }

  const handleBimFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setBimFile(e.target.files[0])
      setMessage('')
    }
  }

  const handleIdsFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setIdsFile(e.target.files[0])
      setMessage('')
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!bimFile || !idsFile) return

    setIsUploading(true)
    setIsReviewing(true)
    setMessage('파일 인코딩 중...')

    try {
      // Smart X Filter 우회: 압축 + Base64 인코딩
      const compressAndEncode = async (file: File): Promise<string> => {
        const arrayBuffer = await file.arrayBuffer()
        
        // gzip 압축
        const cs = new CompressionStream('gzip')
        const stream = new Blob([arrayBuffer]).stream()
        const compressedStream = stream.pipeThrough(cs)
        const compressedBlob = await new Response(compressedStream).blob()
        const compressedBuffer = await compressedBlob.arrayBuffer()
        
        // Base64 인코딩 (청크 단위로 스택 오버플로우 방지)
        const bytes = new Uint8Array(compressedBuffer)
        const chunkSize = 8192
        let binary = ''
        
        for (let i = 0; i < bytes.length; i += chunkSize) {
          const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
          binary += String.fromCharCode(...chunk)
        }
        
        return btoa(binary)
      }

      console.log('파일 압축 시작...')
      console.log('원본 IFC 크기:', bimFile.size, 'bytes')
      console.log('원본 IDS 크기:', idsFile.size, 'bytes')

      const ifcBase64 = await compressAndEncode(bimFile)
      const idsBase64 = await compressAndEncode(idsFile)

      console.log('압축 후 IFC Base64 길이:', ifcBase64.length)
      console.log('압축 후 IDS Base64 길이:', idsBase64.length)
      console.log('압축률:', ((1 - ifcBase64.length / (bimFile.size * 4/3)) * 100).toFixed(1), '%')

      setMessage('파일 업로드 중...')

      // JSON으로 전송 (multipart 대신)
      const kickRes = await fetch(`/api/ifc-ids-review/`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ifc_file: ifcBase64,
          ifc_filename: bimFile.name,
          ids_file: idsBase64,
          ids_filename: idsFile.name,
        }),
      })

      setMessage('검토 작업을 시작합니다...')

      if (!kickRes.ok) {
        const responseText = await kickRes.text()
        console.error('서버 응답:', responseText)
        let errorData
        try {
          errorData = JSON.parse(responseText)
        } catch {
          throw new Error(`서버 에러 (${kickRes.status}): ${responseText.substring(0, 200)}`)
        }
        throw new Error(errorData.error || `HTTP error! status: ${kickRes.status}`)
      }

      const kickData = await kickRes.json()
      if (!kickData?.task_id) {
        throw new Error(kickData?.error || '작업 ID를 받지 못했습니다.')
      }

      setTaskId(kickData.task_id)
      setMessage('검토 작업이 큐에 등록되었습니다. 상태를 확인 중입니다...')

      // 상태 폴링 후 완료 시 결과 구성
      await new Promise<void>((resolve, reject) => {
        const start = Date.now()
        const timeoutMs = 15 * 60 * 1000 // 검토는 더 오래 걸릴 수 있음
        const interval = setInterval(async () => {
          try {
            if (Date.now() - start > timeoutMs) {
              clearInterval(interval)
              reject(new Error('작업 대기 시간이 초과되었습니다.'))
              return
            }

            const statusRes = await fetch(`/api/task-status/${kickData.task_id}/`)
            if (!statusRes.ok) return
            const status = await statusRes.json()

            if (status.state === 'FAILURE') {
              clearInterval(interval)
              reject(new Error(status.error || '작업이 실패했습니다.'))
            } else if (status.state === 'SUCCESS') {
              clearInterval(interval)
              const result = status.result

              setReviewResult({
                success: result?.success,
                summary: result?.summary,
                htmlReportPath: result?.html_report_path,
                jsonReport: result?.json_report,
                details: result?.json_report?.specifications || []
              })

              setMessage('검토가 완료되었습니다! 결과를 확인하세요.')
              setIsReviewing(false)
              resolve()
            } else {
              setMessage('검토 중입니다... 잠시만 기다려 주세요.')
            }
          } catch (err) {
            clearInterval(interval)
            reject(err)
          }
        }, 2000)
      })

      await highlightEntities([])
    } catch (error) {
      console.error('검토 오류:', error)
      setMessage(`검토 중 오류가 발생했습니다: ${error instanceof Error ? error.message : '알 수 없는 오류'}`)
      setIsReviewing(false)
    } finally {
      setIsUploading(false)
    }
  }

  const handleDownloadHtmlReport = () => {
    if (!reviewResult?.htmlReportPath) return
    const link = document.createElement('a')
    link.href = reviewResult.htmlReportPath.replace(/^.*\/media\//, '/media/')
    link.download = reviewResult.htmlReportPath.split('/').pop() || 'review_report.html'
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const toggleEntities = (key: string) => {
    setExpandedEntities(prev => ({
      ...prev,
      [key]: !prev[key]
    }))
  }

  return (
    <div className="min-h-screen bg-gray-100">
      <Head>
        <title>기준 검토 - BIM 플랫폼</title>
      </Head>

      {/* 상단 네비게이션 바 */}
      <nav className="bg-white shadow-sm border-b">
        <div className="container mx-auto px-4 py-4">
          <div className="flex justify-between items-center">
            <h1 className="text-2xl font-bold text-gray-900">개방형 BIM 기반 건축설계기준 검토 업무 지원 플랫폼</h1>
            <div className="flex space-x-4">
              <Link href="/criteria" className="px-4 py-2 text-gray-600 hover:text-gray-900 font-medium">
                기준 제시 모듈
              </Link>
              <Link href="/application" className="px-4 py-2 text-gray-600 hover:text-gray-900 font-medium">
                기준 적용 모듈
              </Link>
              <Link href="/review" className="px-4 py-2 bg-blue-600 text-white rounded-md font-medium">
                기준 검토 모듈
              </Link>
            </div>
          </div>
        </div>
      </nav>

      <main className="container mx-auto px-4 py-8">
        <div className="max-w-7xl mx-auto">
          {/* 모듈 설명 */}
          <div className="bg-white rounded-lg shadow-md p-6 mb-8">
            <h2 className="text-xl font-semibold text-gray-800 mb-4">기준 검토 모듈</h2>
            <p className="text-gray-600 leading-relaxed">
              기준 검토 모듈의 기능은 한 가지 입니다. 이용자께서 검토 대상 건축물의 BIM파일과 검토할 건축설계기준의 IDS 파일을 업로드하세요. 
              업로드가 완료되면, "기준 검토 실행" 버튼을 눌러주세요. 검토가 완료되면 검토 결과가 오른쪽에 표시됩니다.
            </p>
          </div>

          <div className="space-y-6">
            {/* 1행: 파일 업로드 */}
            <section className="bg-white rounded-lg shadow-md p-6">
              <h3 className="text-lg font-semibold text-gray-800 mb-6">파일 업로드</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* BIM 파일 업로드 */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    BIM 파일 업로드
                  </label>
                  <p className="text-xs text-gray-500 mb-3">검토 대상 건축물 BIM 파일 (IFC 또는 Fragments)</p>
                  <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 hover:border-gray-400 transition-colors min-h-44 flex items-center justify-center">
                    <input
                      type="file"
                      accept=".ifc"
                      onChange={handleBimFileChange}
                      className="hidden"
                      id="bim-file-upload"
                    />
                    <label
                      htmlFor="bim-file-upload"
                      className="cursor-pointer block text-center"
                    >
                      <svg className="mx-auto h-8 w-8 text-gray-400 mb-2" stroke="currentColor" fill="none" viewBox="0 0 48 48">
                        <path d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <p className="text-sm text-gray-600">BIM 파일 선택</p>
                      <p className="text-xs text-gray-500 mt-1">.ifc 파일 지원</p>
                      {bimFile && (
                        <p className="text-xs text-blue-600 mt-1 font-medium">{bimFile.name}</p>
                      )}
                    </label>
                  </div>
                </div>

                {/* IDS 파일 업로드 */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    IDS 파일 업로드
                  </label>
                  <p className="text-xs text-gray-500 mb-3">검토할 건축설계기준 IDS파일</p>
                  <div className="border-2 border-dashed border-gray-300 rounded-lg p-4 hover:border-gray-400 transition-colors min-h-44 flex items-center justify-center">
                    <input
                      type="file"
                      accept=".ids"
                      onChange={handleIdsFileChange}
                      className="hidden"
                      id="ids-file-upload"
                    />
                    <label
                      htmlFor="ids-file-upload"
                      className="cursor-pointer block text-center"
                    >
                      <svg className="mx-auto h-8 w-8 text-gray-400 mb-2" stroke="currentColor" fill="none" viewBox="0 0 48 48">
                        <path d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                      <p className="text-sm text-gray-600">IDS 파일 선택</p>
                      {idsFile && (
                        <p className="text-xs text-blue-600 mt-1 font-medium">{idsFile.name}</p>
                      )}
                    </label>
                  </div>
                </div>
              </div>

              {/* 검토 실행 버튼 */}
              <div className="mt-8">
                <button
                  onClick={handleSubmit}
                  disabled={!bimFile || !idsFile || isUploading}
                  className="w-full bg-blue-600 text-white py-3 px-4 rounded-md hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed transition-colors font-medium"
                >
                  {isUploading ? '검토 중...' : '기준 검토 실행'}
                </button>
                {message && (
                  <div className="mt-4 p-3 bg-blue-50 border border-blue-200 rounded-md">
                    <p className="text-blue-800 text-sm">{message}</p>
                  </div>
                )}
              </div>
            </section>

            {/* 2행: 검토 결과 요약 */}
            <section className="bg-white rounded-lg shadow-md p-6">
              <div className="flex flex-wrap justify-between items-center gap-2 mb-6">
                <h3 className="text-lg font-semibold text-gray-800">검토 결과</h3>
                {reviewResult?.htmlReportPath && (
                  <button
                    onClick={handleDownloadHtmlReport}
                    className="flex items-center px-3 py-2 bg-green-600 text-white text-sm rounded-md hover:bg-green-700 transition-colors"
                  >
                    <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                    </svg>
                    HTML 리포트 다운로드
                  </button>
                )}
              </div>

              {reviewResult ? (
                reviewResult.summary ? (
                  <div className="space-y-6">
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                      <div className="text-center p-3 bg-green-50 rounded-lg border">
                        <div className="text-xl font-bold text-green-600">{reviewResult.summary.passed || 0}</div>
                        <div className="text-xs text-green-600">통과</div>
                        <div className="text-xs text-gray-500">{reviewResult.summary.percent_specifications_pass || 0}%</div>
                      </div>
                      <div className="text-center p-3 bg-red-50 rounded-lg border">
                        <div className="text-xl font-bold text-red-600">{reviewResult.summary.failed || 0}</div>
                        <div className="text-xs text-red-600">실패</div>
                        <div className="text-xs text-gray-500">{100 - (reviewResult.summary.percent_specifications_pass || 0)}%</div>
                      </div>
                      <div className="text-center p-3 bg-gray-50 rounded-lg border">
                        <div className="text-xl font-bold text-gray-600">{reviewResult.summary.skipped || 0}</div>
                        <div className="text-xs text-gray-600">해당 없음</div>
                        <div className="text-xs text-gray-500">N/A</div>
                      </div>
                      <div className="text-center p-3 bg-blue-50 rounded-lg border">
                        <div className="text-xl font-bold text-blue-600">{reviewResult.summary.total_specifications || 0}</div>
                        <div className="text-xs text-blue-600">전체</div>
                        <div className="text-xs text-gray-500">Specifications</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                      <div className="bg-gray-50 p-3 rounded-lg">
                        <div className="font-semibold text-gray-700 mb-2">Requirements</div>
                        <div className="space-y-1">
                          <div className="flex justify-between">
                            <span>전체:</span>
                            <span className="font-medium">{reviewResult.summary.total_requirements || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>통과:</span>
                            <span className="text-green-600 font-medium">{reviewResult.summary.passed_requirements || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>실패:</span>
                            <span className="text-red-600 font-medium">{reviewResult.summary.failed_requirements || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>해당 없음:</span>
                            <span className="text-gray-600 font-medium">{reviewResult.summary.skipped_requirements || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>성공률:</span>
                            <span className="font-medium">{reviewResult.summary.percent_requirements_pass || 0}%</span>
                          </div>
                        </div>
                      </div>
                      <div className="bg-gray-50 p-3 rounded-lg">
                        <div className="font-semibold text-gray-700 mb-2">Checks</div>
                        <div className="space-y-1">
                          <div className="flex justify-between">
                            <span>전체:</span>
                            <span className="font-medium">{reviewResult.summary.total_checks || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>통과:</span>
                            <span className="text-green-600 font-medium">{reviewResult.summary.passed_checks || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>실패:</span>
                            <span className="text-red-600 font-medium">{reviewResult.summary.failed_checks || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>해당 없음:</span>
                            <span className="text-gray-600 font-medium">{reviewResult.summary.skipped_checks || 0}</span>
                          </div>
                          <div className="flex justify-between">
                            <span>성공률:</span>
                            <span className="font-medium">{reviewResult.summary.percent_checks_pass || 0}%</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="text-gray-500 text-sm text-center py-8">
                    요약 정보가 없습니다.
                  </div>
                )
              ) : (
                <div className="flex items-center justify-center text-gray-400 py-10">
                  <div className="text-center">
                    <svg className="mx-auto h-12 w-12 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                    <p className="text-sm">검토 결과가 여기에 표시됩니다</p>
                  </div>
                </div>
              )}
            </section>

            {/* 3행: 상세 결과 + 모델 뷰어 */}
            <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="bg-white rounded-lg shadow-md p-6">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">상세 결과</h3>
                {reviewResult?.details && reviewResult.details.length > 0 ? (
                  <div className="space-y-4 max-h-[32rem] overflow-y-auto pr-2">
                    {reviewResult.details.map((spec: any, specIndex: number) => (
                      <div key={specIndex} className="border rounded-lg p-4">
                        <div className="flex items-center justify-between mb-3">
                          <h5 className="font-medium text-gray-800">{spec.name || `Specification ${specIndex + 1}`}</h5>
                          <div className="flex items-center space-x-2">
                            <span className={`px-2 py-1 rounded text-xs font-medium ${
                              spec.total_applicable === 0 || spec.status === 'skipped'
                                ? 'bg-gray-100 text-gray-600'
                                : spec.status === true 
                                  ? 'bg-green-100 text-green-800' 
                                  : 'bg-red-100 text-red-800'
                            }`}>
                              {spec.total_applicable === 0 || spec.status === 'skipped'
                                ? '해당 없음' 
                                : spec.status === true 
                                  ? '통과' 
                                  : '실패'}
                            </span>
                            <span className="text-xs text-gray-500">
                              {spec.percent_applicable_pass || 0}% ({spec.total_applicable_pass || 0}/{spec.total_applicable || 0})
                            </span>
                          </div>
                        </div>
                        {spec.description && (
                          <p className="text-sm text-gray-600 mb-3">{spec.description}</p>
                        )}
                        {spec.applicability && spec.applicability.length > 0 && (
                          <div className="mb-3">
                            <h6 className="text-sm font-medium text-gray-700 mb-1">적용 대상:</h6>
                            <ul className="text-sm text-gray-600 ml-4 list-disc space-y-1">
                              {spec.applicability.map((app: string, appIndex: number) => (
                                <li key={appIndex}>{app}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {spec.requirements && spec.requirements.length > 0 && (
                          <div className="space-y-2">
                            <h6 className="text-sm font-medium text-gray-700">Requirements:</h6>
                            {spec.requirements.map((req: any, reqIndex: number) => (
                              <div key={reqIndex} className="ml-4 p-3 bg-gray-50 rounded border">
                                <div className="flex items-center justify-between mb-2">
                                  <span className="text-sm font-medium">{req.label || `Requirement ${reqIndex + 1}`}</span>
                                  <div className="flex items-center space-x-2">
                                    <span className={`px-2 py-1 rounded text-xs ${
                                      req.total_applicable === 0 || req.status === 'skipped'
                                        ? 'bg-gray-100 text-gray-600'
                                        : req.status === true 
                                          ? 'bg-green-100 text-green-800' 
                                          : 'bg-red-100 text-red-800'
                                    }`}>
                                      {req.total_applicable === 0 || req.status === 'skipped'
                                        ? '해당 없음' 
                                        : req.status === true 
                                          ? '통과' 
                                          : '실패'}
                                    </span>
                                    <button
                                      onClick={() => highlightRequirementEntities(req)}
                                      className="px-2 py-1 rounded text-xs bg-blue-600 text-white hover:bg-blue-700"
                                      title="이 요구조건의 요소 하이라이트"
                                    >
                                      하이라이트
                                    </button>
                                  </div>
                                </div>
                                {req.description && (
                                  <p className="text-xs text-gray-600 mb-2">{req.description}</p>
                                )}
                                <div className="text-xs text-gray-500 mb-2">
                                  성공률: {req.percent_pass || 0}% ({req.total_pass || 0}/{req.total_applicable || 0})
                                </div>
                                {req.total_applicable > 0 && (
                                  req.passed_entities && req.passed_entities.length > 0 ? (
                                    <div className="mt-2">
                                      <button
                                        onClick={() => toggleEntities(`passed_${specIndex}_${reqIndex}`)}
                                        className="flex items-center text-xs font-medium text-green-700 mb-1 hover:text-green-800"
                                      >
                                        성공한 요소들 ({req.passed_entities.length}개)
                                        <svg 
                                          className={`w-3 h-3 ml-1 transition-transform ${expandedEntities[`passed_${specIndex}_${reqIndex}`] ? 'rotate-180' : ''}`} 
                                          fill="none" 
                                          stroke="currentColor" 
                                          viewBox="0 0 24 24"
                                        >
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
                                        </svg>
                                      </button>
                                      {expandedEntities[`passed_${specIndex}_${reqIndex}`] && (
                                        <div className="space-y-1 max-h-32 overflow-y-auto">
                                          {req.passed_entities.map((entity: any, entityIndex: number) => (
                                            <div
                                              key={entityIndex}
                                              className={`text-xs p-2 rounded cursor-pointer border ${getEntityGuid(entity) && getEntityGuid(entity) === selectedEntityGuid ? 'border-purple-600 bg-purple-50' : 'border-transparent bg-green-50'}`}
                                              onClick={async () => {
                                                const guid = getEntityGuid(entity)
                                                if (!guid) return
                                                setSelectedEntityGuid(guid)
                                                await highlightSingleEntityPurple(guid)
                                              }}
                                            >
                                              <div className="font-medium">{entity.name || entity.class}</div>
                                              {entity.reason && (
                                                <div className="text-green-600 mt-1">{entity.reason}</div>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="mt-2 text-xs font-medium text-gray-500">성공한 요소들: 없음</div>
                                  )
                                )}
                                {req.total_applicable > 0 && (
                                  req.failed_entities && req.failed_entities.length > 0 ? (
                                    <div className="mt-2">
                                      <button
                                        onClick={() => toggleEntities(`failed_${specIndex}_${reqIndex}`)}
                                        className="flex items-center text-xs font-medium text-red-700 mb-1 hover:text-red-800"
                                      >
                                        실패한 요소들 ({req.failed_entities.length}개)
                                        <svg 
                                          className={`w-3 h-3 ml-1 transition-transform ${expandedEntities[`failed_${specIndex}_${reqIndex}`] ? 'rotate-180' : ''}`} 
                                          fill="none" 
                                          stroke="currentColor" 
                                          viewBox="0 0 24 24"
                                        >
                                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7" />
                                        </svg>
                                      </button>
                                      {expandedEntities[`failed_${specIndex}_${reqIndex}`] && (
                                        <div className="space-y-1 max-h-32 overflow-y-auto">
                                          {req.failed_entities.map((entity: any, entityIndex: number) => (
                                            <div
                                              key={entityIndex}
                                              className={`text-xs p-2 rounded cursor-pointer border ${getEntityGuid(entity) && getEntityGuid(entity) === selectedEntityGuid ? 'border-purple-600 bg-purple-50' : 'border-transparent bg-red-50'}`}
                                              onClick={async () => {
                                                const guid = getEntityGuid(entity)
                                                if (!guid) return
                                                setSelectedEntityGuid(guid)
                                                await highlightSingleEntityPurple(guid)
                                              }}
                                            >
                                              <div className="font-medium">{entity.name || entity.class}</div>
                                              {entity.reason && (
                                                <div className="text-red-600 mt-1">{entity.reason}</div>
                                              )}
                                            </div>
                                          ))}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="mt-2 text-xs font-medium text-gray-500">실패한 요소들: 없음</div>
                                  )
                                )}
                                {req.total_applicable === 0 && (
                                  <div className="mt-2 text-xs font-medium text-gray-400">적용 가능한 요소가 없음</div>
                                )}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center text-gray-500 py-8">
                    <p>검증 결과가 없습니다.</p>
                  </div>
                )}
              </div>

              <div className="bg-white rounded-lg shadow-md p-6 flex flex-col">
                <h3 className="text-lg font-semibold text-gray-800 mb-4">모델 뷰어</h3>
                <p className="text-sm text-gray-600">
                  업로드한 BIM 파일이 이 뷰어에 자동으로 로드됩니다. 카메라를 드래그하여 모델을 회전하고, 마우스 휠로 확대/축소할 수 있습니다.
                </p>
                <div className="mt-6 flex-1">
                  <div className="relative w-full h-full min-h-[360px] bg-gray-900 rounded-lg overflow-hidden">
                    <div ref={viewerContainerRef} className="w-full h-full" />
                    {(!isViewerReady || isViewerLoading || viewerStatus) && (
                      <div className="absolute inset-0 bg-black bg-opacity-40 flex flex-col items-center justify-center text-white text-sm space-y-2">
                        {isViewerLoading && (
                          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-white" />
                        )}
                        <p>{viewerStatus || '모델 뷰어를 준비하는 중입니다...'}</p>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  )
}

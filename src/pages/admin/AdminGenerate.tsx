import { useState, useEffect } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "sonner";
import { Loader2, Sparkles, Database, Zap } from "lucide-react";

interface Job {
  id: string;
  params: any;
  status: string;
  cache_hit: boolean;
  inserted_count: number;
  created_at: string;
}

export default function AdminGenerate() {
  const { roles, loading } = useAuth();
  const isAdmin = roles?.includes("admin");

  const [examType, setExamType] = useState("general");
  const [topic, setTopic] = useState("math");
  const [difficulty, setDifficulty] = useState(3);
  const [count, setCount] = useState(5);
  const [bloom, setBloom] = useState("understand");
  const [model, setModel] = useState("google/gemini-3-flash-preview");
  const [insert, setInsert] = useState(true);
  const [busy, setBusy] = useState(false);
  const [lastResult, setLastResult] = useState<any>(null);
  const [jobs, setJobs] = useState<Job[]>([]);

  const loadJobs = async () => {
    const { data } = await supabase
      .from("generation_jobs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(15);
    setJobs((data as Job[]) ?? []);
  };

  useEffect(() => {
    if (isAdmin) loadJobs();
  }, [isAdmin]);

  if (loading) return <div className="p-6">Loading…</div>;
  if (!isAdmin) return <Navigate to="/app" replace />;

  const generate = async () => {
    setBusy(true);
    setLastResult(null);
    try {
      const { data, error } = await supabase.functions.invoke("generate-questions", {
        body: { exam_type: examType, topic, difficulty, count, bloom_level: bloom, model, insert },
      });
      if (error) throw error;
      if ((data as any)?.error) throw new Error((data as any).error);
      setLastResult(data);
      toast.success(
        `${(data as any).cache_hit ? "Cache hit" : "Generated"}: ${(data as any).count} questions, ${(data as any).inserted} inserted`
      );
      loadJobs();
    } catch (e: any) {
      toast.error(e.message ?? "Generation failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background p-4 md:p-8">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="flex items-center gap-3">
          <Sparkles className="text-primary" />
          <div>
            <h1 className="text-2xl font-bold">AI Question Generation</h1>
            <p className="text-sm text-muted-foreground">Generate MCQs with cached reuse to minimize cost.</p>
          </div>
        </header>

        <Card className="p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label>Exam type</Label>
              <Input value={examType} onChange={(e) => setExamType(e.target.value)} />
            </div>
            <div>
              <Label>Topic</Label>
              <Input value={topic} onChange={(e) => setTopic(e.target.value)} />
            </div>
            <div>
              <Label>Difficulty (1–5)</Label>
              <Input type="number" min={1} max={5} value={difficulty} onChange={(e) => setDifficulty(+e.target.value)} />
            </div>
            <div>
              <Label>Count (1–20)</Label>
              <Input type="number" min={1} max={20} value={count} onChange={(e) => setCount(+e.target.value)} />
            </div>
            <div>
              <Label>Bloom level</Label>
              <Select value={bloom} onValueChange={setBloom}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["remember","understand","apply","analyze","evaluate","create"].map(b => (
                    <SelectItem key={b} value={b}>{b}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>Model</Label>
              <Select value={model} onValueChange={setModel}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="google/gemini-3-flash-preview">Gemini 3 Flash (fast/cheap)</SelectItem>
                  <SelectItem value="google/gemini-2.5-flash">Gemini 2.5 Flash</SelectItem>
                  <SelectItem value="google/gemini-2.5-pro">Gemini 2.5 Pro (best)</SelectItem>
                  <SelectItem value="openai/gpt-5-mini">GPT-5 Mini</SelectItem>
                  <SelectItem value="openai/gpt-5">GPT-5</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={insert} onChange={(e) => setInsert(e.target.checked)} />
            Insert into question bank (approved)
          </label>

          <Button onClick={generate} disabled={busy} className="w-full" size="lg">
            {busy ? <Loader2 className="animate-spin" /> : <Sparkles />} Generate
          </Button>
        </Card>

        {lastResult && (
          <Card className="p-5 space-y-2">
            <div className="flex items-center gap-2 text-sm">
              {lastResult.cache_hit ? <Database className="text-success" size={18} /> : <Zap className="text-warning" size={18} />}
              <span className="font-medium">
                {lastResult.cache_hit ? "Cache hit (no AI cost)" : "Fresh generation"}
              </span>
              <span className="text-muted-foreground">· {lastResult.count} produced · {lastResult.inserted} inserted</span>
            </div>
            <details className="text-xs">
              <summary className="cursor-pointer">Preview JSON</summary>
              <pre className="mt-2 p-3 bg-muted rounded overflow-auto max-h-96">{JSON.stringify(lastResult.questions, null, 2)}</pre>
            </details>
          </Card>
        )}

        <Card className="p-5">
          <h2 className="font-semibold mb-3">Recent jobs</h2>
          <div className="space-y-2">
            {jobs.length === 0 && <p className="text-sm text-muted-foreground">No jobs yet.</p>}
            {jobs.map((j) => (
              <div key={j.id} className="flex items-center justify-between text-sm border-b border-border pb-2">
                <div>
                  <div className="font-medium">{j.params?.topic} · diff {j.params?.difficulty} · ×{j.params?.count}</div>
                  <div className="text-xs text-muted-foreground">{new Date(j.created_at).toLocaleString()}</div>
                </div>
                <div className="text-right">
                  <div className={j.cache_hit ? "text-success" : "text-warning"}>
                    {j.cache_hit ? "cached" : "fresh"}
                  </div>
                  <div className="text-xs text-muted-foreground">+{j.inserted_count}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
